import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ChevronLeft, Pencil, Phone, Printer } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  HOLLOW_CHANGE_PASSES,
  MY_PROFILE,
  passes,
  passesPerBlade,
} from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { reservationArrival } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { CalendarTime } from "./apps/calendar/row";
import { Crest, JerseyDisc } from "./brand";
import { type ProfileContext, profileAccessKey, profileQuery } from "./client";
import { QueryFailure } from "./dashboard";
import { DisciplinePanel } from "./discipline";
import { HockeySweater } from "./entry-sweater";
import { MySignInMethods } from "./my-sign-in";
import { PersonSignIn } from "./person-sign-in";
import { SharpenForm } from "./player";
import { PositionsPanel } from "./positions";
import { ProfileFormStyles } from "./profile-form";
import { WorkPlayer, WorkStyles } from "./sharpening";
import styles from "./staff-profile.css?url";
import {
  CHANGE_RULE,
  EditProfile,
  ManagerPhone,
  Preference,
} from "./staff-profile-edit";
import {
  Avatar,
  Button,
  Empty,
  HollowValue,
  Modal,
  Notice,
  Pending,
  Sheet,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { useTabletUp } from "./use-tablet-up";
import { scopedSearch, useWorkspace } from "./workspace";

type View = {
  data: ProfileContext;
  self: boolean;
  memberApp: boolean;
  operator: boolean;
  administrator: boolean;
  contact: boolean;
  teamOn: boolean;
  sharpening: boolean;
};

/** An alternate id is meaningful only on the explicit staff route. */
export function PlayerProfile({
  selfOnly = false,
  memberApp = false,
}: {
  selfOnly?: boolean;
  memberApp?: boolean;
} = {}) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const id = selfOnly || memberApp ? undefined : search.id;
  const read = useQuery(profileQuery(scope.guild, id));
  if (read.isPending) return <Pending page />;
  if (read.isError)
    return (
      <QueryFailure error={read.error} retry={() => void read.refetch()} />
    );
  const data = read.data;
  const self = !id;
  const teamOn = moduleOn(scope, "team") && moduleOn(data, "team");
  const operator = scope.operator && data.operator;
  const administrator = scope.administrator && data.administrator;
  const contact =
    scope.manager && data.manager && teamOn && !!data.profile.person.id;
  const sharpening =
    moduleOn(scope, "sharpening") &&
    moduleOn(data, "sharpening") &&
    (self || operator);
  if (
    data.guildId !== scope.guild ||
    (id && (data.profile.discord_id !== id || (!operator && !contact)))
  )
    return <Empty>Profile unavailable.</Empty>;
  return (
    <ProfileView
      key={[
        profileAccessKey(data),
        data.profile.person.id,
        self,
        memberApp,
        operator,
        administrator,
        contact,
        teamOn,
        sharpening,
      ].join(":")}
      {...{
        data,
        self,
        memberApp,
        operator,
        administrator,
        contact,
        teamOn,
        sharpening,
      }}
    />
  );
}

function PersonLine({ data, self }: Pick<View, "data" | "self">) {
  const { profile, guildId } = data;
  const name = profile.person.name || profile.discord_name;
  const number = profile.person.number;
  const team =
    profile.person.team_override || profile.team?.name || profile.team_name;
  const linked = !profile.person.team_override && profile.team;
  return (
    <div className="staff-identity">
      {self ? (
        <HockeySweater
          app="player"
          guild={guildId}
          identity={number ? { name, number } : undefined}
        />
      ) : (
        <Avatar
          name={name}
          size={56}
          src={
            profile.avatar
              ? `/avatars/${profile.discord_id}/${profile.avatar}.png`
              : undefined
          }
        />
      )}
      <div className="staff-identity-text">
        <h1>{name}</h1>
        {self && number && <span className="sr-only">Jersey {number}</span>}
        <div className="staff-affiliation">
          {!self && number && <JerseyDisc number={number} size={32} />}
          {team && (
            <span className="staff-club">
              {linked && (
                <Crest
                  team={{
                    name: team,
                    logoUrl: linked.logo_emoji_id
                      ? `/team-logos/${linked.logo_emoji_id}.png`
                      : null,
                  }}
                  size={22}
                  decorative
                />
              )}
              {team}
            </span>
          )}
          {!profile.registered_at && <StatusBadge status="unregistered" />}
        </div>
      </div>
    </div>
  );
}

function IdentityFacts({ data }: { data: ProfileContext }) {
  const { profile } = data;
  const alias =
    profile.discord_name && profile.discord_name !== profile.person.name
      ? profile.discord_name
      : null;
  const registered =
    profile.registered_at &&
    new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: data.timeZone ?? DEFAULT_TIMEZONE,
    }).format(profile.registered_at);
  if (!alias && !registered) return null;
  return (
    <dl className="staff-records staff-facts">
      {alias && (
        <div>
          <dt>Discord name</dt>
          <dd>{alias}</dd>
        </div>
      )}
      {registered && (
        <div>
          <dt>Registered</dt>
          <dd>{registered}</dd>
        </div>
      )}
    </dl>
  );
}

type Mode = "edit" | "hollow" | "sharpen" | "phone";

function ProfileView(props: View) {
  const {
    data,
    self,
    operator,
    administrator,
    contact,
    memberApp,
    teamOn,
    sharpening,
  } = props;
  const { profile, guildId } = data;
  const search = useSearch({ strict: false });
  const viewer = useQueryClient().getQueryData(profileQuery(guildId).queryKey);
  // A manager can also open their own row through People. Their Clear records a personal refusal.
  const ownContact = self || viewer?.profile.person.id === profile.person.id;
  const [mode, setMode] = useState<Mode>();
  const sheet = !useTabletUp();
  const Layer = sheet ? Sheet : Modal;
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const close = () => {
    setMode(undefined);
  };
  const done = (message: string) => {
    if (!active.current) return;
    toast(message);
    close();
  };
  const registered = !!profile.registered_at;
  const identity = self || operator;
  const work = operator && sharpening;
  const editor = { data, sheet, onClose: close, onSaved: done };
  return (
    <div className="staff-profile" data-compact={!sharpening || undefined}>
      <link rel="stylesheet" href={styles} precedence="staff-profile" />
      <ProfileFormStyles />
      {work && <WorkStyles />}
      {!self && (
        <Link
          className="staff-back"
          to="/profiles"
          search={scopedSearch(search, guildId)}
        >
          <ChevronLeft size={16} aria-hidden /> People
        </Link>
      )}
      <section
        className="staff-title"
        aria-label={self ? MY_PROFILE : "Player profile"}
      >
        <PersonLine data={data} self={self} />
        <div className="staff-actions">
          {work && (
            <Button
              variant={registered ? "primary" : "secondary"}
              onClick={() => setMode("sharpen")}
            >
              Sharpen
            </Button>
          )}
          {identity && (
            <Button
              variant={!work || !registered ? "primary" : "secondary"}
              aria-label={registered ? "Edit profile" : "Set up profile"}
              onClick={() => setMode("edit")}
            >
              <Pencil size={16} aria-hidden />
              {registered ? "Edit" : "Set up profile"}
            </Button>
          )}
          {contact && (
            <Button
              variant={identity ? "secondary" : "primary"}
              onClick={() => setMode("phone")}
            >
              <Phone size={16} aria-hidden />
              Edit phone
            </Button>
          )}
          {work && !memberApp && (
            <Link
              className="button button--secondary desktop-only"
              to="/labels"
              search={scopedSearch(search, guildId, { id: profile.discord_id })}
            >
              <Printer size={16} aria-hidden />
              Labels
            </Link>
          )}
        </div>
      </section>
      <div className="staff-columns">
        <div className="staff-sections">
          {!sharpening && <IdentityFacts data={data} />}
          {self && teamOn && data.positions && (
            <PositionsPanel
              data={data}
              kind={data.positions.kind}
              ranking={data.positions.ranking}
            />
          )}
          {sharpening && (
            <>
              <Skates data={data} self={self} edit={() => setMode("hollow")} />
              <Reservations data={data} memberApp={memberApp} />
            </>
          )}
          {self && <MySignInMethods />}
          {!self && administrator && (
            <PersonSignIn
              discordId={profile.discord_id}
              name={profile.person.name || profile.discord_name}
            />
          )}
        </div>
        {(sharpening || (self && teamOn && data.discipline)) && (
          <div className="staff-sections">
            {self && teamOn && data.discipline && (
              <DisciplinePanel data={data} />
            )}
            {sharpening && <History data={data} />}
          </div>
        )}
      </div>
      {mode === "edit" && identity && (
        <EditProfile
          {...editor}
          self={self}
          teamOn={teamOn}
          sharpening={sharpening}
        />
      )}
      {mode === "phone" && contact && (
        <ManagerPhone {...editor} self={ownContact} />
      )}
      {mode === "hollow" && registered && sharpening && (
        <Preference {...editor} self={self} />
      )}
      {mode === "sharpen" && work && (
        <SharpenForm
          context={data}
          onSaved={done}
          startWalkIn
          layout={(form, actions, busy) => (
            <Layer title="Sharpen" onClose={close} busy={busy} footer={actions}>
              <div className="stack">
                <WorkPlayer
                  name={profile.person.name || profile.discord_name}
                  number={profile.person.number}
                />
                {form}
              </div>
            </Layer>
          )}
        />
      )}
    </div>
  );
}

function Skates({
  data,
  self,
  edit,
}: Pick<View, "data" | "self"> & { edit: () => void }) {
  const { profile, hollows } = data;
  const current = profile.current_hollow;
  const preferred = profile.preferred_hollow;
  return (
    <section className="staff-section staff-skates">
      <div className="preference-heading">
        <h2>{self ? "My skates" : "Hollow"}</h2>
        {profile.registered_at && (
          <Button
            variant={playerHollow(profile) ? "secondary" : "primary"}
            onClick={edit}
          >
            {playerHollow(profile) ? "Change hollow" : "Set hollow"}
          </Button>
        )}
      </div>
      {current || preferred ? (
        <dl className="staff-hollows">
          {current && (
            <div>
              <dt>
                {current === preferred ? "On skates & preferred" : "On skates"}
              </dt>
              <dd>
                <HollowValue id={current} catalog={hollows} />
              </dd>
            </div>
          )}
          {preferred && preferred !== current && (
            <div>
              <dt>Preferred hollow</dt>
              <dd>
                <HollowValue id={preferred} catalog={hollows} />
              </dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="muted">No hollow set.</p>
      )}
      {current && preferred && current !== preferred && (
        <Notice tone="warning">{CHANGE_RULE}</Notice>
      )}
    </section>
  );
}

function reservationStatus(r: Profile["reservations"][number]) {
  if (r.outcome === "not-sharpened") return "not-sharpened" as const;
  if (r.completed_at) return "sharpened" as const;
  if (r.cancelled) return "cancelled" as const;
  return undefined;
}

function Reservations({ data, memberApp }: Pick<View, "data" | "memberApp">) {
  const { profile, hollows, timeZone } = data;
  return (
    <section className="staff-section">
      <h2>Reservations</h2>
      {!profile.reservations.length ? (
        <p className="muted">No reservations.</p>
      ) : (
        <ul className="staff-records" aria-label="Reservations">
          {profile.reservations.map((r) => {
            const status = reservationStatus(r);
            return (
              <li key={`${r.session_id}:${r.slot}`}>
                <div className="staff-record-about">
                  <b>{r.description}</b>
                  <span>
                    {memberApp ? (
                      <CalendarTime
                        startsAt={reservationArrival(r.session_starts_at, r)}
                        timeZone={timeZone ?? DEFAULT_TIMEZONE}
                        showDate
                      />
                    ) : (
                      when(r.starts_at, timeZone)
                    )}
                    {!memberApp && " · "}
                    <span>Slot {r.slot + 1}</span>
                  </span>
                  {r.hollow_change ? (
                    <span>{passesPerBlade(HOLLOW_CHANGE_PASSES)}</span>
                  ) : null}
                </div>
                <div className="staff-record-outcome">
                  <span className="staff-transition">
                    <HollowValue id={r.hollow_id} catalog={hollows} />
                    {r.actual_hollow_id &&
                      r.actual_hollow_id !== r.hollow_id && (
                        <>
                          <ArrowRight size={16} aria-hidden />
                          <span className="sr-only">Changed to</span>
                          <HollowValue
                            id={r.actual_hollow_id}
                            catalog={hollows}
                          />
                        </>
                      )}
                  </span>
                  {status && <StatusBadge status={status} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function History({ data }: Pick<View, "data">) {
  const { profile, hollows, timeZone } = data;
  return (
    <section className="staff-section">
      <h2>Sharpening history</h2>
      {profile.used_hollows.length > 0 && (
        <ul className="staff-uses" aria-label="Hollows used">
          {profile.used_hollows.map((use) => (
            <li key={use.hollow_id}>
              <HollowValue id={use.hollow_id} catalog={hollows} />{" "}
              <span className="muted">{use.completed}×</span>
            </li>
          ))}
        </ul>
      )}
      {!profile.history.length ? (
        <p className="muted">No sharpenings.</p>
      ) : (
        <ul className="staff-records" aria-label="Sharpening history">
          {profile.history.map((event) => (
            <li key={event.id}>
              <div className="staff-record-about">
                <b>{event.description}</b>
                <span>{when(event.created_at / 1000, timeZone)}</span>
              </div>
              <div className="staff-record-outcome">
                <HollowValue id={event.hollow_id} catalog={hollows} />
                {event.passes_per_blade ? (
                  <span className="muted">
                    {passes(Math.round(event.passes_per_blade))}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
