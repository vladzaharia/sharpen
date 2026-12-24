import { useQuery } from "@tanstack/react-query";
import { useContext, useRef, useState } from "react";
import {
  HOLLOW_CHANGE_PASSES,
  PHONE_REFUSED,
  passesPerBlade,
} from "../src/copy";
import { COMMON_HOLLOWS } from "../src/hollows";
import { ApiError, type ProfileContext, personPhoneQuery } from "./client";
import { FormLayer, type OwnLayer, ProfileForm } from "./profile-form";
import { PhoneEditor } from "./profile-phone";
import {
  Button,
  Failure,
  Field,
  HollowSelect,
  HollowValue,
  Modal,
  Notice,
  Pending,
  SelectField,
  Sheet,
} from "./ui";
import { useMutationPost, useWrite } from "./use-write";
import { WriteError } from "./write-error";

export const CHANGE_RULE = `Next sharpening requires ${passesPerBlade(HOLLOW_CHANGE_PASSES)}.`;
type Editor = {
  data: ProfileContext;
  self: boolean;
  sheet: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
};

/** No number on a profile read. Opening the contact editor starts a fresh, short-lived read. */
export function ManagerPhone({ data, self, sheet, onClose, onSaved }: Editor) {
  const { guildId, profile, csrf } = data;
  const personId = profile.person.id;
  const read = useQuery({
    ...personPhoneQuery(guildId, personId),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const save = useMutationPost("/api/profile-action", guildId, csrf);
  const [blocked, setBlocked] = useState<Error>();
  const Own = useContext(FormLayer);
  const Layer = Own ?? (sheet ? Sheet : Modal);
  const title = "Edit phone";
  if (
    !blocked &&
    read.isSuccess &&
    read.isFetchedAfterMount &&
    read.data.edit &&
    !read.data.refused
  )
    return (
      <PhoneEditor
        title={title}
        guild={guildId}
        phone={read.data.phone}
        mine={self}
        sheet={sheet}
        onClose={onClose}
        save={async (phone) => {
          try {
            await save({ action: "phone-save", personId, phone });
          } catch (error) {
            if (
              error instanceof ApiError &&
              (error.status === 401 ||
                error.status === 403 ||
                error.message === PHONE_REFUSED)
            )
              setBlocked(error);
            throw error;
          }
          onSaved(phone ? "Phone saved." : "Phone cleared.");
        }}
      />
    );
  return (
    <Layer
      title={title}
      onClose={onClose}
      footer={<Button onClick={onClose}>Back to player</Button>}
    >
      {blocked ? (
        blocked.message === PHONE_REFUSED ? (
          <p>{PHONE_REFUSED}.</p>
        ) : (
          <WriteError guild={guildId} error={blocked} reset={onClose} />
        )
      ) : read.isError ? (
        <Failure error={read.error} retry={() => void read.refetch()} />
      ) : !read.isFetchedAfterMount || read.isPending ? (
        <Pending />
      ) : (
        <p>
          {read.data.refused
            ? `${PHONE_REFUSED}.`
            : "Phone editing unavailable."}
        </p>
      )}
    </Layer>
  );
}

const OTHER = "other";
export function EditProfile({
  data,
  sheet,
  self,
  sharpening,
  teamOn,
  onClose,
  onSaved,
  layer,
}: Editor & { sharpening: boolean; teamOn: boolean; layer?: OwnLayer }) {
  const { profile, guildId, teams, hollows } = data;
  const registered = !!profile.registered_at;
  const write = useWrite(guildId, data.csrf, true);
  const savedName = profile.person.name || profile.discord_name;
  const savedTeam =
    profile.person.team_override || profile.team_name || "Independent";
  const initial =
    profile.team?.id || (savedTeam === "Independent" ? "" : OTHER);
  const [name, setName] = useState(savedName);
  const savedJersey = profile.person.stored_number || profile.person.number;
  const [number, setNumber] = useState(savedJersey);
  const [team, setTeam] = useState(initial);
  const [custom, setCustom] = useState(initial === OTHER ? savedTeam : "");
  const picked = profile.preferred_hollow ?? profile.current_hollow ?? "";
  const [preferred, setPreferred] = useState(picked);
  const unsaved =
    name !== savedName ||
    number !== savedJersey ||
    team !== initial ||
    custom !== (initial === OTHER ? savedTeam : "") ||
    preferred !== picked;
  const selected =
    team === OTHER
      ? custom.trim()
      : team
        ? teams.find((row) => row.id === team)?.name
        : "Independent";
  const missing = teamOn && team && team !== OTHER && !selected;
  const unchanged =
    registered &&
    name.trim() === savedName &&
    number === savedJersey &&
    (!teamOn || selected === savedTeam);
  const busy = write.isPending;
  const valid =
    !!name.trim() && /^\d{1,2}$/.test(number) && (!teamOn || !!selected);
  return (
    <ProfileForm
      title={registered ? "Edit profile" : "Set up profile"}
      sheet={sheet}
      layer={layer}
      busy={busy}
      disabled={unchanged || !valid}
      unsaved={unsaved}
      onClose={onClose}
      onSave={() =>
        write.mutate(
          {
            action: "profile-save",
            profileId: profile.discord_id,
            name: name.trim(),
            number,
            team: teamOn ? selected : savedTeam,
            preferredHollow: !registered && sharpening ? preferred : undefined,
          },
          { onSuccess: () => onSaved("Profile saved.") },
        )
      }
    >
      <Field label="Name">
        <input
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          required
          disabled={busy}
        />
      </Field>
      <div className="staff-edit-fields">
        <Field label="Jersey number">
          <input
            name="number"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            inputMode="numeric"
            pattern="[0-9]{1,2}"
            data-invalid="Use 0 to 99, or 00."
            maxLength={2}
            required
            disabled={busy}
          />
        </Field>
        {teamOn && (
          <SelectField
            label="Team"
            value={team}
            onValueChange={setTeam}
            empty="Independent"
            disabled={busy}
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
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            maxLength={80}
            required
            disabled={busy}
          />
        </Field>
      )}
      {missing && <Notice tone="warning">Choose a team again.</Notice>}
      {sharpening && !registered && (
        <HollowSelect
          label="Hollow"
          catalog={hollows}
          value={preferred}
          onChange={setPreferred}
          empty="Not set"
          disabled={busy}
        />
      )}
      <p className="staff-audience">
        {teamOn && sharpening
          ? registered
            ? "Teammates and sharpeners see these details."
            : "Teammates see the name and number. Sharpeners also see the hollow."
          : teamOn
            ? "Teammates see these details."
            : sharpening
              ? "Sharpeners see these details."
              : self
                ? "Managers see these details."
                : "The player sees these details."}
      </p>
      {write.error && (
        <WriteError error={write.error} guild={guildId} reset={write.reset} />
      )}
    </ProfileForm>
  );
}

export function Preference({ data, self, sheet, onClose, onSaved }: Editor) {
  const { profile, guildId, hollows } = data;
  const firstQuick = useRef<HTMLInputElement>(null);
  const saved = profile.preferred_hollow;
  const [preferred, setPreferred] = useState(
    saved ?? profile.current_hollow ?? "",
  );
  const write = useWrite(guildId, data.csrf, true);
  const quick = [
    ...new Set(
      [
        saved,
        profile.current_hollow,
        ...profile.used_hollows.map((h) => h.hollow_id),
        ...COMMON_HOLLOWS.slice(0, 3),
      ].filter((id): id is string => !!id && hollows.some((h) => h.id === id)),
    ),
  ].slice(0, 6);
  const busy = write.isPending;
  return (
    <ProfileForm
      title={saved || profile.current_hollow ? "Change hollow" : "Set hollow"}
      sheet={sheet}
      initialFocus={quick.length ? firstQuick : undefined}
      busy={busy}
      disabled={
        !preferred ||
        preferred === saved ||
        !hollows.some((h) => h.id === preferred)
      }
      onClose={onClose}
      onSave={() =>
        write.mutate(
          {
            action: "profile-preference",
            profileId: profile.discord_id,
            preferredHollow: preferred,
          },
          { onSuccess: () => onSaved("Hollow saved.") },
        )
      }
    >
      {quick.length > 0 && (
        <fieldset className="staff-quick">
          <legend className="sr-only">Quick picks</legend>
          {quick.map((id, index) => (
            <label key={id}>
              <HollowValue id={id} catalog={hollows} />
              <input
                ref={index === 0 ? firstQuick : undefined}
                type="radio"
                name="quick"
                checked={preferred === id}
                onChange={() => setPreferred(id)}
                disabled={busy}
              />
            </label>
          ))}
        </fieldset>
      )}
      <HollowSelect
        label="All hollows"
        catalog={hollows}
        value={preferred}
        onChange={setPreferred}
        required
        disabled={busy}
      />
      {preferred &&
        profile.current_hollow &&
        preferred !== profile.current_hollow && (
          <Notice tone="warning">{CHANGE_RULE}</Notice>
        )}
      <p className="staff-audience">
        {self
          ? "Sharpeners see this preference."
          : "The player and sharpeners see this preference."}
      </p>
      {write.error && (
        <WriteError error={write.error} guild={guildId} reset={write.reset} />
      )}
    </ProfileForm>
  );
}
