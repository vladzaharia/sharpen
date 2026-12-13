import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowRight, Pencil, RotateCw } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import {
  counted,
  HOLLOW_CHANGE_BADGE,
  HOLLOW_CHANGE_PASSES,
  MY_PROFILE,
  PHONE,
  PHONE_WHO,
  PHONE_WHO_THEIRS,
  passes,
  passesPerBlade,
} from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { reservationArrival } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { CalendarTime } from "./apps/calendar/row";
import { Crest, JerseyDisc, useChangeMotion } from "./brand";
import {
  type Directory,
  directoryQuery,
  type ProfileContext,
  personPhoneQuery,
  profileQuery,
} from "./client";
import { QueryContent } from "./dashboard";
import { DisciplinePanel } from "./discipline";
import { FilterBar, ListRow, RowList } from "./list";
import { HollowReadout, SharpenForm } from "./player";
import { PositionsPanel } from "./positions";
import {
  Avatar,
  Button,
  Empty,
  Failure,
  Field,
  Form,
  formData,
  HollowSelect,
  HollowValue,
  Modal,
  Notice,
  PageHeading,
  Panel,
  Pending,
  ReservationRow,
  SelectField,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";
import { WriteError } from "./write-error";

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

/** A person as the lists show them: picture, jersey disc, name, and the team by its logo. */
function PersonLine({ profile, self }: { profile: Profile; self: boolean }) {
  const name = profile.person.name || profile.discord_name;
  const logo =
    !profile.person.team_override && profile.team?.logo_emoji_id
      ? `/team-logos/${profile.team.logo_emoji_id}.png`
      : null;
  const team = profile.team_name;
  return (
    <div className="person-line">
      <Avatar
        name={name}
        size={48}
        src={
          profile.avatar
            ? `/avatars/${profile.discord_id}/${profile.avatar}.png`
            : undefined
        }
      />
      {profile.person.number && (
        <JerseyDisc
          number={profile.person.number}
          size={48}
          variant={self ? "me" : "default"}
        />
      )}
      <div className="person-line__text">
        <h2>{name}</h2>
        <span className="person-line__team">
          {profile.team && !profile.person.team_override && (
            <Crest team={{ name: team, logoUrl: logo }} size={22} decorative />
          )}
          {team || (profile.registered_at ? "No team" : "Unregistered")}
        </span>
      </div>
    </div>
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

export function PlayerProfile({
  selfOnly = false,
  memberApp = false,
}: {
  selfOnly?: boolean;
  memberApp?: boolean;
} = {}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const id = selfOnly ? undefined : search.id;
  return (
    <QueryContent query={useQuery(profileQuery(guild, id))}>
      {(data) => (
        <ProfileView
          key={data.profile.discord_id}
          data={data}
          self={!id}
          memberApp={memberApp}
        />
      )}
    </QueryContent>
  );
}

const CHANGE_RULE = `Next sharpening requires ${passesPerBlade(HOLLOW_CHANGE_PASSES)}.`;

function reservationStatus(
  r: ProfileContext["profile"]["reservations"][number],
) {
  if (r.outcome === "not-sharpened") return "not-sharpened" as const;
  if (r.completed_at) return "sharpened" as const;
  if (r.cancelled) return "cancelled" as const;
  return undefined;
}

function ProfileView({
  data,
  self,
  memberApp,
}: {
  data: ProfileContext;
  self: boolean;
  memberApp: boolean;
}) {
  const { profile, guildId, hollows } = data;
  const search = useSearch({ strict: false });
  const [mode, setMode] = useState<"edit" | "hollow" | "sharpen">();
  const [busy, setBusy] = useState(false);
  const done = (message: string) => {
    toast(message);
    setMode(undefined);
  };
  const registered = Boolean(profile.registered_at);
  const edit =
    registered || (!self && !data.operator) ? "Edit profile" : "Set up profile";
  // Sharpening's sections leave the profile while it is off, and a manager who is not an operator never sees another person's.
  const sharpening = moduleOn(data, "sharpening") && (self || data.operator);
  const pending =
    sharpening &&
    profile.preferred_hollow &&
    profile.current_hollow &&
    profile.preferred_hollow !== profile.current_hollow;
  return (
    <>
      <PageHeading title={self ? MY_PROFILE : "Player profile"}>
        {!memberApp && data.operator && sharpening && (
          <Link
            className="button button--secondary desktop-only"
            to="/labels"
            search={scopedSearch(search, guildId, { id: profile.discord_id })}
          >
            Labels
          </Link>
        )}
        <Button
          className="heading-action"
          variant={registered ? "secondary" : "primary"}
          aria-label={edit}
          onClick={() => setMode("edit")}
        >
          <Pencil size={16} aria-hidden />
          <span>{edit}</span>
        </Button>
      </PageHeading>
      <div className="office-profile">
        <section className="staff-person">
          <PersonLine profile={profile} self={self} />
          {sharpening && (
            <div className="profile-hollows">
              <HollowReadout profile={profile} catalog={hollows} />
              {registered && (
                <Button
                  variant={playerHollow(profile) ? "secondary" : "primary"}
                  onClick={() => setMode("hollow")}
                >
                  {playerHollow(profile) ? "Change hollow" : "Set hollow"}
                </Button>
              )}
            </div>
          )}
          {pending && <Notice tone="warning">{CHANGE_RULE}</Notice>}
        </section>
        {self &&
          moduleOn(data, "team") &&
          (data.positions || data.discipline) && (
            <div className="profile-sections">
              {data.positions && (
                <PositionsPanel
                  data={data}
                  kind={data.positions.kind}
                  ranking={data.positions.ranking}
                />
              )}
              {data.discipline && (
                <DisciplinePanel
                  data={{ ...data, discipline: data.discipline }}
                />
              )}
            </div>
          )}
        {sharpening && (
          <div className="profile-sections">
            <Panel title="Reservations">
              {!profile.reservations.length && <Empty>No reservations.</Empty>}
              <div className="record-list">
                {profile.reservations.map((r) => (
                  <ReservationRow
                    key={`${r.session_id}:${r.slot}`}
                    slot={r.slot + 1}
                    name={r.description}
                    meta={
                      <>
                        {memberApp ? (
                          <CalendarTime
                            startsAt={reservationArrival(
                              r.session_starts_at,
                              r,
                            )}
                            timeZone={data.timeZone ?? DEFAULT_TIMEZONE}
                            showDate
                          />
                        ) : (
                          when(r.starts_at, data.timeZone)
                        )}
                        {r.hollow_change
                          ? memberApp
                            ? HOLLOW_CHANGE_BADGE
                            : ` · ${HOLLOW_CHANGE_BADGE}`
                          : null}
                      </>
                    }
                    hollow={
                      <span className="actions hollow-transition">
                        <HollowValue id={r.hollow_id} catalog={hollows} />
                        {r.actual_hollow_id &&
                          r.actual_hollow_id !== r.hollow_id && (
                            <>
                              <ArrowRight aria-hidden size={14} />
                              <HollowValue
                                id={r.actual_hollow_id}
                                catalog={hollows}
                              />
                            </>
                          )}
                      </span>
                    }
                    status={reservationStatus(r)}
                  />
                ))}
              </div>
            </Panel>
            <Panel
              title="Sharpening history"
              actions={
                data.operator && (
                  <Button onClick={() => setMode("sharpen")}>Sharpen</Button>
                )
              }
            >
              {profile.used_hollows.length > 0 && (
                <div className="actions history-hollows">
                  {profile.used_hollows.map((use) => (
                    <span className="history-hollow" key={use.hollow_id}>
                      <HollowValue id={use.hollow_id} catalog={hollows} />
                      <span className="muted">{use.completed}×</span>
                    </span>
                  ))}
                </div>
              )}
              {!profile.history.length && <Empty>No sharpenings.</Empty>}
              <div className="record-list">
                {profile.history.map((event, i) => (
                  <div className="history-row" key={event.id ?? i}>
                    <span className="record-label">
                      <strong>{event.description}</strong>
                      <span>
                        {when(event.created_at / 1000, data.timeZone)}
                      </span>
                    </span>
                    <HollowValue id={event.hollow_id} catalog={hollows} />
                    {event.passes_per_blade ? (
                      <span className="muted">
                        {passes(Math.round(event.passes_per_blade))}
                      </span>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        )}
      </div>
      {mode === "edit" && (
        <EditProfile
          data={data}
          self={self}
          phoneOnly={!self && !data.operator}
          onClose={() => setMode(undefined)}
          onSaved={done}
        />
      )}
      {mode === "hollow" && (
        <Preference
          data={data}
          onClose={() => setMode(undefined)}
          onSaved={done}
        />
      )}
      {mode === "sharpen" && (
        <Modal title="Sharpen" onClose={() => setMode(undefined)} busy={busy}>
          <SharpenForm context={data} onSaved={done} busyChange={setBusy} />
        </Modal>
      )}
    </>
  );
}

const OTHER = "other";

function EditProfile({
  data,
  self,
  phoneOnly,
  onClose,
  onSaved,
}: {
  data: ProfileContext;
  self: boolean;
  /** A manager who is not an operator fills in another person's phone number and nothing else. */
  phoneOnly: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { profile, guildId, teams, hollows } = data;
  const form = useId();
  const [preferred, setPreferred] = useState(playerHollow(profile) || "");
  const [team, setTeam] = useState(
    profile.team?.id || (profile.person.team_override ? OTHER : ""),
  );
  const write = useWrite(guildId, data.csrf, true);
  const teamOn = moduleOn(data, "team");
  const sharpening = moduleOn(data, "sharpening");
  const canReadPhone = data.manager && teamOn;
  const phone = useQuery({
    ...personPhoneQuery(guildId, profile.person.id),
    enabled: canReadPhone,
    // A private number belongs to this open editor only.
    gcTime: 0,
  });
  const editPhone = canReadPhone && phone.isSuccess && phone.data.edit;
  const [phoneDraft, setPhoneDraft] = useState<string>();
  const savedNumber = phone.data?.phone ?? "";
  const phoneChanged =
    editPhone && phoneDraft !== undefined && phoneDraft !== savedNumber;
  const disabled = write.isPending || (phoneOnly && !phoneChanged);
  async function save(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    if (disabled) return;
    try {
      if (phoneChanged)
        await write.mutateAsync({
          action: "phone-save",
          personId: profile.person.id,
          phone: phoneDraft,
        });
      if (phoneOnly) return onSaved("Profile saved.");
      await write.mutateAsync({
        action: "profile-save",
        profileId: profile.discord_id,
        name: fields.get("name"),
        number: fields.get("number"),
        team: !teamOn
          ? profile.person.team_override || profile.team_name || "Independent"
          : team === OTHER
            ? fields.get("teamOverride")
            : teams.find((t) => t.id === team)?.name || "Independent",
        preferredHollow:
          profile.registered_at || !sharpening ? undefined : preferred,
      });
      onSaved("Profile saved.");
    } catch {}
  }
  return (
    <Modal
      title={
        profile.registered_at || phoneOnly ? "Edit profile" : "Set up profile"
      }
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button variant="primary" type="submit" form={form} disabled={disabled}>
          Save
        </Button>
      }
    >
      <Form id={form} className="stack" onSubmit={(e) => void save(e)}>
        {!phoneOnly && (
          <>
            <Field label="Name">
              <input
                name="name"
                defaultValue={profile.person.name || profile.discord_name}
                maxLength={80}
                required
              />
            </Field>
            <div className="form-grid">
              <Field label="Number">
                <input
                  name="number"
                  defaultValue={profile.person.number}
                  inputMode="numeric"
                  pattern="[0-9]{1,2}"
                  data-invalid="Use 0 to 99."
                  maxLength={2}
                  required
                />
              </Field>
              {teamOn && (
                <SelectField
                  label="Team"
                  value={team}
                  onValueChange={setTeam}
                  empty="Independent"
                  options={[
                    ...teams.map((t) => ({ value: t.id, label: t.name })),
                    { value: OTHER, label: "Other" },
                  ]}
                />
              )}
            </div>
            {teamOn && team === OTHER && (
              <Field label="Team name">
                <input
                  name="teamOverride"
                  defaultValue={profile.person.team_override}
                  maxLength={80}
                  required
                />
              </Field>
            )}
            {sharpening && !profile.registered_at && (
              <HollowSelect
                label="Hollow"
                catalog={hollows}
                value={preferred}
                onChange={setPreferred}
                empty="Not set"
              />
            )}
          </>
        )}
        {phoneOnly && canReadPhone && phone.isPending && <Pending />}
        {phone.isError && (
          <Failure error={phone.error} retry={() => void phone.refetch()} />
        )}
        {phoneOnly && (!canReadPhone || (phone.isSuccess && !editPhone)) && (
          <Empty>Phone editing unavailable.</Empty>
        )}
        {editPhone && (
          <Field label={PHONE}>
            <input
              name="phone"
              type="tel"
              autoComplete="off"
              value={phoneDraft ?? savedNumber}
              onChange={(event) => setPhoneDraft(event.target.value)}
              maxLength={32}
            />
          </Field>
        )}
        {editPhone && (
          <p className="note">{self ? PHONE_WHO : PHONE_WHO_THEIRS}</p>
        )}
        {write.error && (
          <WriteError error={write.error} guild={guildId} reset={write.reset} />
        )}
      </Form>
    </Modal>
  );
}

function Preference({
  data,
  onClose,
  onSaved,
}: {
  data: ProfileContext;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { profile, guildId, hollows } = data;
  const form = useId();
  const firstQuick = useRef<HTMLInputElement>(null);
  const savedHollow = playerHollow(profile) || "";
  const [preferred, setPreferred] = useState(savedHollow);
  const write = useWrite(guildId, data.csrf, true);
  const quick = [
    ...new Set(
      [
        savedHollow,
        ...profile.used_hollows.map((h) => h.hollow_id),
        "radius-1_2",
        "radius-5_8",
        "fire-1_2",
      ].filter(
        (id): id is string => Boolean(id) && hollows.some((h) => h.id === id),
      ),
    ),
  ].slice(0, 6);
  async function save(event: FormEvent<HTMLFormElement>) {
    formData(event);
    try {
      await write.mutateAsync({
        action: "profile-preference",
        profileId: profile.discord_id,
        preferredHollow: preferred,
      });
      onSaved("Hollow saved.");
    } catch {}
  }
  return (
    <Modal
      title={savedHollow ? "Change hollow" : "Set hollow"}
      initialFocus={quick.length ? firstQuick : undefined}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          variant="primary"
          type="submit"
          form={form}
          disabled={write.isPending || !preferred || preferred === savedHollow}
        >
          Save
        </Button>
      }
    >
      <Form id={form} className="stack" onSubmit={(e) => void save(e)}>
        <fieldset className="quick-hollows">
          <legend>Quick picks</legend>
          {quick.map((id, index) => (
            <label className="quick-hollow" key={id}>
              <input
                ref={index === 0 ? firstQuick : undefined}
                type="radio"
                name="quick"
                checked={preferred === id}
                onChange={() => setPreferred(id)}
              />
              <HollowValue id={id} catalog={hollows} />
            </label>
          ))}
        </fieldset>
        <HollowSelect
          label="All hollows"
          catalog={hollows}
          value={preferred}
          onChange={setPreferred}
          required
        />
        {preferred &&
          profile.current_hollow &&
          preferred !== profile.current_hollow && (
            <Notice tone="warning">{CHANGE_RULE}</Notice>
          )}
        {write.error && (
          <WriteError error={write.error} guild={guildId} reset={write.reset} />
        )}
      </Form>
    </Modal>
  );
}
