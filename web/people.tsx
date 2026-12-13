import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { counted } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { JerseyDisc, useChangeMotion } from "./brand";
import { type Directory, directoryQuery } from "./client";
import { QueryContent } from "./dashboard";
import { FilterBar, ListRow, RowList } from "./list";
import {
  Avatar,
  Button,
  Empty,
  HollowValue,
  Notice,
  PageHeading,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

export function People() {
  const scope = useWorkspace();
  const { guild } = scope;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const q = search.q || "";
  const start = Number(search.offset);
  const offset = Number.isSafeInteger(start) && start > 0 ? start : 0;
  const [text, setText] = useState(q);
  // The query this page last put in the address; any other change came from outside.
  const pushed = useRef(q);
  useEffect(() => {
    if (q === pushed.current) return;
    pushed.current = q;
    setText(q);
  }, [q]);
  const query = useQuery({
    ...directoryQuery(guild, q, offset),
    placeholderData: keepPreviousData,
  });
  // Typing searches as you go; the address follows once you pause.
  useEffect(() => {
    const value = text.trim();
    if (value === q) return;
    const timer = setTimeout(() => {
      pushed.current = value;
      void navigate({
        to: "/profiles",
        search: scopedSearch(search, guild, { q: value || undefined }),
        replace: true,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [text, q, guild, navigate, search]);
  return (
    <>
      <PageHeading title="People">
        {query.data && <SyncMembers data={query.data} />}
      </PageHeading>
      <div className="directory-search">
        <FilterBar
          search={{
            value: text,
            onChange: (value) => setText(value.slice(0, 100)),
            placeholder: "Name, number, or team",
          }}
        />
        <DirectoryCount
          data={query.isPlaceholderData ? undefined : query.data}
          offset={offset}
        />
      </div>
      <QueryContent query={query}>
        {(data) => (
          <PeopleList
            data={data}
            q={q}
            offset={offset}
            withTeam={
              scope.manager && moduleOn(scope, "team") && data.teams.length > 1
            }
            clear={() => setText("")}
          />
        )}
      </QueryContent>
    </>
  );
}

function DirectoryCount({
  data,
  offset,
}: {
  data?: Directory;
  offset: number;
}) {
  const ref = useChangeMotion<HTMLSpanElement>(data?.total, "count");
  return (
    <span className="directory-count" ref={ref} aria-live="polite">
      {!data?.total
        ? null
        : data.total > data.profiles.length && data.profiles.length > 0
          ? `${offset + 1}–${offset + data.profiles.length} of ${data.total}`
          : counted(data.total, "member")}
    </span>
  );
}

function SyncMembers({ data }: { data: Directory }) {
  const { guild, operator } = useWorkspace();
  const write = useWrite(guild, data.csrf, true);
  if (!operator) return null;
  const synced = data.sync?.completedAt
    ? `Synced ${when(data.sync.completedAt / 1000, data.timeZone)}`
    : undefined;
  return (
    <Button
      disabled={write.isPending}
      title={synced}
      onClick={() =>
        write.mutate(
          { action: "sync-members" },
          {
            onSuccess: () => toast("Syncing members."),
            onError: (error) => toast(error.message, "error"),
          },
        )
      }
    >
      <RotateCw size={16} aria-hidden /> Sync members
    </Button>
  );
}

/** The one dim line of a person's row: number, then the team on a server with several. */
function personMeta(profile: Profile, withTeam: boolean) {
  const own = profile.person.team_override || profile.team?.name || "";
  return [
    profile.person.number && profile.avatar ? `#${profile.person.number}` : "",
    profile.registered_at
      ? withTeam || profile.person.team_override
        ? own || "No team"
        : own
          ? ""
          : "No team"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function PeopleList({
  data,
  q,
  offset,
  withTeam,
  clear,
}: {
  data: Directory;
  q: string;
  offset: number;
  withTeam: boolean;
  clear: () => void;
}) {
  const { guild, operator } = useWorkspace();
  const search = useSearch({ strict: false });
  const nextSearch = (query: string, next = 0) =>
    scopedSearch(search, guild, {
      q: query || undefined,
      offset: next ? String(next) : undefined,
    });
  const paged =
    offset > 0 || (data.profiles.length === 100 && offset + 100 < data.total);
  return (
    <div className="people">
      {data.sync?.error && <Notice tone="warning">{data.sync.error}</Notice>}
      {data.profiles.length === 0 ? (
        <Empty
          action={
            q && (
              <Button variant="secondary" onClick={clear}>
                Clear search
              </Button>
            )
          }
        >
          {q ? "No matching players." : "No players yet."}
        </Empty>
      ) : (
        <RowList label="People" cells={{ lead: true, badge: true, last: true }}>
          {data.profiles.map((profile) => {
            const name = profile.person.name || profile.discord_name;
            const hollow = playerHollow(profile);
            return (
              <ListRow
                key={profile.discord_id}
                className="people-line list-row--wrap"
                name={name}
                meta={personMeta(profile, withTeam)}
                open={
                  <Link
                    to="/profile"
                    search={scopedSearch(search, guild, {
                      id: profile.discord_id,
                    })}
                  >
                    {null}
                  </Link>
                }
                lead={
                  !profile.avatar && profile.person.number ? (
                    <JerseyDisc number={profile.person.number} />
                  ) : (
                    <Avatar
                      name={name}
                      size={32}
                      src={
                        profile.avatar
                          ? `/avatars/${profile.discord_id}/${profile.avatar}.png`
                          : undefined
                      }
                    />
                  )
                }
                badge={
                  !profile.registered_at ? (
                    <StatusBadge status="unregistered" />
                  ) : operator ? (
                    <HollowValue id={hollow} catalog={data.hollows} />
                  ) : null
                }
              />
            );
          })}
        </RowList>
      )}
      {paged && (
        <div className="actions pagination">
          {offset > 0 && (
            <Link
              className="button button--secondary"
              to="/profiles"
              search={nextSearch(q, offset - 100)}
            >
              Previous
            </Link>
          )}
          {data.profiles.length === 100 && offset + 100 < data.total && (
            <Link
              className="button button--secondary"
              to="/profiles"
              search={nextSearch(q, offset + 100)}
            >
              Next
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

export { PlayerProfile } from "./staff-profile";
