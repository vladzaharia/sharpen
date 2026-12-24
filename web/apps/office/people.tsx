import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Button,
  DataTable,
  Empty,
  Failure,
  IconButton,
  InFlight,
  Menu,
  MenuItem,
  Plate,
  SearchField,
  Segmented,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { counted } from "../../../src/copy";
import { monthDay } from "../../../src/core/game-clock";
import { officeAccess } from "../../../src/core/office";
import { playerHollow } from "../../../src/hollows";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { type Directory, directoryQuery } from "../../client";
import { QueryFailure } from "../../dashboard";
import { useRosterDenial } from "../../office-roster";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Avatar, HollowValue, Pending, StatusBadge, when } from "../../ui";
import { useDraftPage } from "../../use-current-page";
import { usePageDetail } from "../../use-page-search";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useSwap } from "./parts/office-pane";
import {
  type CellTeam,
  orNone,
  PersonCellStyles,
  TeamCell,
} from "./parts/person-cells";
import css from "./people.css?url";
import { ProfilePane } from "./person";

const PAGE = 100;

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

export function PeoplePage({
  person,
}: {
  /** Whose pane stands open, on the address of one profile. */
  person?: string;
} = {}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const { sharpening, people } = officeAccess(scope);
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const detail = usePageDetail("player");
  const open = person ?? detail.value;
  const { swap, Held } = useSwap();
  const registered = search.registered === "1";
  const q = (search.q ?? "").slice(0, 100).trim();
  const start = Number(search.offset);
  const offset = Number.isSafeInteger(start) && start > 0 ? start : 0;
  const { markInput, isDraftCurrent } = useDraftPage();
  const [draft, setDraft] = useState({ q, text: q });
  // History can change the search while this input is mounted.
  if (draft.q !== q)
    setDraft({ q, text: draft.text.trim() === q ? draft.text : q });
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
  const sync = useSync(data, query.isFetching);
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
    <Place
      id="office-people"
      title="People"
      paint="snow"
      low
      sign={<Sign of="members" />}
      fact={data?.total}
      action={
        sharpening && (
          <div className="office-people__do">
            <Menu
              label="More"
              trigger={
                <IconButton label="More">
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              <MenuItem disabled={!sync.ready} onClick={sync.start}>
                <span className="office-people__sync">
                  Sync members
                  {sync.last && <small>{sync.last}</small>}
                </span>
              </MenuItem>
            </Menu>
          </div>
        )
      }
      wide
    >
      <Styles href={css} />
      <PersonCellStyles />
      <div className="office-people">
        {sharpening && sync.busy && <InFlight>Syncing members</InFlight>}
        {sharpening && data?.sync?.error && (
          <Failure
            error={new Error(data.sync.error)}
            retry={sync.ready ? sync.start : undefined}
          />
        )}
        <div className="office-people__filters" data-tour="office-people">
          <SearchField
            label="Search people"
            hideLabel
            placeholder="Name, number, or team"
            value={draft.text}
            onChange={(event) => {
              markInput();
              setDraft({ q, text: event.target.value.slice(0, 100) });
            }}
          />
          <Segmented
            label="Registration"
            hideLabel
            value={registered ? "registered" : "all"}
            options={[
              { label: "All", value: "all" },
              { label: "Registered", value: "registered" },
            ]}
            onValueChange={(value) => apply(draft.text, value === "registered")}
          />
        </div>
        <span className="sr-only" aria-live="polite">
          {data && counted(data.total, "member")}
        </span>
        {open && people && (
          <Held>
            <ProfilePane
              key={open}
              discordId={open}
              onClose={
                person
                  ? () =>
                      // Back returns to the page whose link led to this person.
                      router.history.canGoBack()
                        ? router.history.back()
                        : void navigate({
                            to: "/profiles",
                            search: scopedSearch(search, guild, {
                              ...filters(q, registered, offset),
                              id: undefined,
                            }),
                          })
                  : detail.close
              }
            />
          </Held>
        )}
        {data ? (
          <PeopleList
            data={data}
            open={open}
            pick={(id: string) => {
              const next = () => {
                if (!person) return detail.open(id);
                void navigate({
                  to: "/profiles",
                  search: scopedSearch(search, guild, {
                    ...filters(q, registered, offset),
                    id: undefined,
                    player: id,
                  }),
                });
              };
              if (id === open) next();
              else swap(next);
            }}
            q={q}
            offset={offset}
            registered={registered}
            clear={() => apply("", q ? registered : false)}
            sync={
              sharpening && (
                <Button
                  variant="primary"
                  disabled={!sync.ready}
                  onClick={sync.start}
                >
                  Sync members
                </Button>
              )
            }
          />
        ) : !typing && (query.isError || mismatch) ? (
          <QueryFailure
            error={query.error ?? new Error("Directory unavailable.")}
            retry={() => void query.refetch()}
          />
        ) : (
          <Pending />
        )}
      </div>
    </Place>
  );
}

function useSync(data: Directory | undefined, reading: boolean) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data?.csrf ?? "", true);
  const denied = useRosterDenial(guild, "people");
  const busy = syncing(data?.sync) || write.isPending;
  return {
    busy,
    ready: !!data && !busy && !reading,
    last: data?.sync?.completedAt
      ? `Synced ${when(data.sync.completedAt / 1000, data.timeZone)}`
      : undefined,
    start: () =>
      write.mutate(
        { action: "sync-members" },
        {
          onSuccess: () => toast("Syncing members."),
          onError: (error) => {
            denied(error);
            toast(error.message, "error");
          },
        },
      ),
  };
}

type Profile = Directory["profiles"][number];

function Who({
  profile,
  search,
}: {
  profile: Profile;
  search: ReturnType<typeof scopedSearch>;
}) {
  const { person, avatar, discord_name, discord_id } = profile;
  const name = person.name || discord_name;
  return (
    <span className="office-people__who">
      {!avatar && person.number ? (
        <Plate number={person.number} size={32} />
      ) : (
        <Avatar
          name={name}
          size={32}
          src={avatar ? `/avatars/${discord_id}/${avatar}.png` : undefined}
        />
      )}
      <span>
        <Link to="/profiles" search={search} tabIndex={-1}>
          {name}
        </Link>
        {avatar && person.number && <small> #{person.number}</small>}
        {discord_name !== name && <small> {discord_name}</small>}
      </span>
    </span>
  );
}

function PeopleList({
  data,
  open,
  pick,
  q,
  offset,
  registered,
  clear,
  sync,
}: {
  data: Directory;
  open?: string;
  pick: (id: string) => void;
  q: string;
  offset: number;
  registered: boolean;
  clear: () => void;
  /** The way out of a server nobody has read yet. */
  sync: ReactNode;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const { teams, sharpening } = officeAccess(scope);
  // The hollow is the sharpener's; a manager of teams reads it on the person.
  const hollows = sharpening && !teams;
  const search = useSearch({ strict: false });
  const page = (start: number) =>
    scopedSearch(search, guild, filters(q, registered, start));
  const more = offset + data.profiles.length < data.total;
  const several = teams && data.teams.length > 1;
  if (data.profiles.length === 0) {
    const empty = offset
      ? {
          words: "No profiles on this page",
          action: (
            <Link className={buttonClass({})} to="/profiles" search={page(0)}>
              First page
            </Link>
          ),
        }
      : q
        ? {
            words: "No matching profiles",
            action: <Button onClick={clear}>Clear search</Button>,
          }
        : registered
          ? {
              words: "No registered profiles",
              action: <Button onClick={clear}>Show all</Button>,
            }
          : { words: "No members yet", action: sync };
    return <Empty action={empty.action}>{empty.words}</Empty>;
  }
  const team = ({ person, team: on, registered_at }: Profile) => {
    if (!registered_at) return null;
    if (person.team_override) return person.team_override;
    if (!on) return orNone();
    return several ? <TeamCell teams={[on as CellTeam]} /> : null;
  };
  // With one team the column would say the same on each row.
  const withTeam =
    several ||
    data.profiles.some(
      (one) => one.registered_at && (one.person.team_override || !one.team),
    );
  return (
    <>
      <DataTable
        label="People"
        columns={[
          { key: "name", label: "Name" },
          ...(withTeam ? [{ key: "team", label: "Team" }] : []),
          hollows
            ? { key: "hollow", label: "Hollow" }
            : { key: "registered", label: "Registered" },
        ]}
        onOpen={(id) => pick(String(id))}
        rows={data.profiles.map((profile) => ({
          id: profile.discord_id,
          current: profile.discord_id === open,
          name: profile.person.name || profile.discord_name,
          cells: [
            <Who
              key="name"
              profile={profile}
              search={scopedSearch(search, guild, {
                ...filters(q, registered, offset),
                player: profile.discord_id,
              })}
            />,
            ...(withTeam ? [team(profile)] : []),
            !profile.registered_at ? (
              <StatusBadge key="state" status="unregistered" />
            ) : hollows ? (
              <HollowValue
                key="state"
                id={playerHollow(profile)}
                catalog={data.hollows}
              />
            ) : (
              monthDay(
                profile.registered_at / 1000,
                data.timeZone ?? DEFAULT_TIMEZONE,
                Date.now() / 1000,
              )
            ),
          ],
        }))}
      />
      {(offset > 0 || more) && (
        <nav className="office-people__pages" aria-label="People pages">
          <span>
            {offset + 1}–{offset + data.profiles.length} of {data.total}
          </span>
          {offset > 0 && (
            <Link
              className={buttonClass({})}
              to="/profiles"
              search={page(offset - PAGE)}
            >
              Previous
            </Link>
          )}
          {more && (
            <Link
              className={buttonClass({})}
              to="/profiles"
              search={page(offset + PAGE)}
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
