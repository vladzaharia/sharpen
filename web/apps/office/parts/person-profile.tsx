import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  CircleDot,
  History,
  Pencil,
  Phone,
  Printer,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { Sweater, type SweaterColors } from "../../../../packages/ui/src";
import {
  cancelReservationLines,
  cancelReservationTitle,
  reservationCancelled,
} from "../../../../src/copy";
import { monthDay, shortDay } from "../../../../src/core/game-clock";
import { moduleOn } from "../../../../src/core/module-registry";
import { officeAccess } from "../../../../src/core/office";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { type ProfileContext, profileQuery } from "../../../client";
import { SharpenForm } from "../../../player";
import {
  FormLayer,
  type FormLayerProps,
  ProfileFormStyles,
} from "../../../profile-form";
import { WorkStyles } from "../../../sharpening";
import { Styles } from "../../../shell/styles";
import {
  History as PastSharpenings,
  Reservations,
} from "../../../staff-profile";
import profileCss from "../../../staff-profile.css?url";
import {
  EditProfile,
  ManagerPhone,
  Preference,
} from "../../../staff-profile-edit";
import {
  ConfirmDialog,
  HollowValue,
  StatusBadge,
  toast,
  when,
} from "../../../ui";
import { useWrite } from "../../../use-write";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { Loses } from "../links";
import { OfficePane, type PaneRow } from "./office-pane";
import css from "./person-pane.css?url";

export type ProfileTaskKind =
  "edit" | "hollow" | "phone" | "sharpen" | "reservations" | "history";

/** The profile of one person as the office may read it: the same request and the same rules of
 * access as the profile page. */
export function usePersonProfile(discordId: string | undefined) {
  const scope = useWorkspace();
  const read = useQuery({
    ...profileQuery(scope.guild, discordId),
    enabled: !!discordId,
  });
  const viewer = useQueryClient().getQueryData(
    profileQuery(scope.guild).queryKey,
  );
  const data = read.data;
  const teamOn = !!data && moduleOn(scope, "team") && moduleOn(data, "team");
  const operator = !!data && scope.operator && data.operator;
  const contact =
    !!data &&
    scope.manager &&
    data.manager &&
    teamOn &&
    !!data.profile.person.id;
  const sharpening =
    !!data &&
    moduleOn(scope, "sharpening") &&
    moduleOn(data, "sharpening") &&
    operator;
  const refused =
    !!data &&
    (data.guildId !== scope.guild ||
      data.profile.discord_id !== discordId ||
      (!operator && !contact));
  return {
    read,
    data: refused ? undefined : data,
    refused,
    teamOn,
    operator,
    contact,
    sharpening,
    /** A manager's own number: their Clear records a refusal of their own. */
    mine: !!data && viewer?.profile.person.id === data.profile.person.id,
    labels: officeAccess(scope).sharpening,
  };
}
export type Person = ReturnType<typeof usePersonProfile>;

export function hollowFacts({ data, sharpening }: Person) {
  if (!data || !sharpening) return [];
  const { profile, hollows, timeZone } = data;
  const current = profile.current_hollow;
  const preferred = profile.preferred_hollow;
  const day = (seconds: number) =>
    monthDay(seconds, Date.now() / 1000, timeZone ?? DEFAULT_TIMEZONE);
  const last = profile.history[0];
  const next = profile.reservations
    .filter(
      (row) =>
        !row.cancelled &&
        !row.completed_at &&
        row.starts_at * 1000 > Date.now(),
    )
    .sort((a, b) => a.starts_at - b.starts_at)[0];
  const facts: { label: string; value: ReactNode }[] = [];
  if (preferred)
    facts.push({
      label: "Hollow",
      value: <HollowValue id={preferred} catalog={hollows} />,
    });
  if (current)
    facts.push({
      label: "On skates",
      value: <HollowValue id={current} catalog={hollows} />,
    });
  if (last)
    facts.push({ label: "Last cut", value: day(last.created_at / 1000) });
  if (next)
    facts.push({
      label: "Next slot",
      value: day(next.starts_at),
    });
  return facts;
}

/** The sweater and what is known about the person, at the head of the pane. */
export function PersonCard({
  name,
  number,
  letter,
  facts,
  colors,
}: {
  colors?: SweaterColors;
  name: string;
  number: string;
  letter?: "C" | "A";
  facts: readonly { label: string; value: ReactNode }[];
}) {
  return (
    <div className="office-person-pane__card">
      {/* Always drawn: without a number the back carries the name alone, and
          the head keeps its height while the facts are read. */}
      <Sweater
        side="back"
        colors={colors}
        name={name}
        number={number}
        letter={letter}
        label={number ? `Jersey ${number}` : "No number"}
      />
      {facts.length > 0 && (
        <dl>
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The rows that open a step of the person's profile. A row is left out where the old page left
 * out its control. */
export function profileRows(
  person: Person,
  open: (task: ProfileTaskKind) => void,
) {
  const { data, operator, contact, sharpening } = person;
  if (!data) return { identity: [] as PaneRow[], skates: [] as PaneRow[] };
  const { profile, hollows } = data;
  const registered = !!profile.registered_at;
  const identity: PaneRow[] = [];
  if (operator)
    identity.push({
      key: "edit",
      sign: <Pencil aria-hidden size={18} />,
      name: registered ? "Edit profile" : "Set up profile",
      end: registered ? undefined : <StatusBadge status="unregistered" />,
      onPress: () => open("edit"),
    });
  if (contact)
    identity.push({
      key: "phone",
      sign: <Phone aria-hidden size={18} />,
      name: "Phone",
      onPress: () => open("phone"),
    });
  const skates: PaneRow[] = [];
  if (sharpening) {
    if (registered)
      skates.push({
        key: "hollow",
        sign: <CircleDot aria-hidden size={18} />,
        name: "Hollow",
        end: profile.preferred_hollow ? (
          <HollowValue id={profile.preferred_hollow} catalog={hollows} />
        ) : (
          "Not set"
        ),
        onPress: () => open("hollow"),
      });
    skates.push(
      {
        key: "reservations",
        sign: <CalendarClock aria-hidden size={18} />,
        name: "Reservations",
        end: profile.reservations.length || "None",
        onPress: () => open("reservations"),
      },
      {
        key: "history",
        sign: <History aria-hidden size={18} />,
        name: "History",
        end: profile.history[0]
          ? when(profile.history[0].created_at / 1000, data.timeZone)
          : "None",
        onPress: () => open("history"),
      },
    );
  }
  return { identity, skates };
}

export function LabelsRow({ person }: { person: Person }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { data, operator, sharpening, labels } = person;
  if (!data || !operator || !sharpening || !labels) return null;
  return (
    <Link
      className="office-person-pane__link desktop-only"
      to="/labels"
      search={scopedSearch(search, guild, { id: data.profile.discord_id })}
    >
      <Printer aria-hidden size={18} />
      Labels
    </Link>
  );
}

const TitleContext = createContext("");

/** The form's own title and buttons, drawn as the pane rather than as a dialog over it. */
function PaneForm({ onClose, busy, footer, children }: FormLayerProps) {
  return (
    <OfficePane
      title={useContext(TitleContext)}
      onClose={onClose}
      busy={busy}
      footer={footer}
      className="office-person-pane office-person--task"
    >
      <PersonStyles />
      {children}
    </OfficePane>
  );
}

export function PersonStyles() {
  return <Styles href={css} />;
}

/** A person's reservations, each one still to come with its way out. */
function CancellableReservations({
  data,
  name,
}: {
  data: NonNullable<Person["data"]>;
  name: string;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, true);
  const [asked, setAsked] = useState<
    NonNullable<Person["data"]>["profile"]["reservations"][number] | null
  >(null);
  const day = asked
    ? shortDay(asked.starts_at, data.timeZone ?? DEFAULT_TIMEZONE)
    : "";
  const close = () => {
    setAsked(null);
    write.reset();
  };
  return (
    <>
      <Reservations
        data={data}
        memberApp={false}
        titled={false}
        onCancel={setAsked}
      />
      {asked && (
        <ConfirmDialog
          title={cancelReservationTitle(name)}
          confirm="Cancel reservation"
          cancel="Keep it"
          tone="danger"
          busy={write.isPending}
          error={write.error}
          onClose={close}
          onConfirm={() =>
            write.mutate(
              {
                action: "reservation-cancel",
                profileId: data.profile.discord_id,
                sessionId: asked.session_id,
                slot: asked.slot,
              },
              {
                onSuccess: () => {
                  toast(reservationCancelled(name, day));
                  close();
                },
              },
            )
          }
        >
          <Loses lines={cancelReservationLines(name, day)} />
        </ConfirmDialog>
      )}
    </>
  );
}

/** One step of a person's profile, standing where the person stood. */
export function ProfileTask({
  task,
  person,
  name,
  onClose,
}: {
  task: ProfileTaskKind;
  person: Person;
  name: string;
  onClose: () => void;
}) {
  const { data } = person;
  if (!data) return null;
  const done = (message: string) => {
    toast(message);
    onClose();
  };
  const editor = { data, sheet: false, onClose, onSaved: done };
  const title = {
    edit: data.profile.registered_at ? `Edit ${name}` : `Set up ${name}`,
    phone: `${name}'s phone`,
    hollow: `${name}'s hollow`,
    sharpen: `Sharpen for ${name}`,
    reservations: `${name}'s reservations`,
    history: `${name}'s sharpening`,
  }[task];
  if (task === "sharpen")
    return (
      <>
        <WorkStyles />
        <SharpenForm
          context={data as ProfileContext}
          onSaved={done}
          startWalkIn
          layout={(form, actions, busy) => (
            <OfficePane
              title={title}
              onClose={onClose}
              busy={busy}
              footer={actions}
              className="office-person-pane office-person--task"
            >
              <PersonStyles />
              {form}
            </OfficePane>
          )}
        />
      </>
    );
  if (task === "reservations" || task === "history")
    return (
      <OfficePane
        title={title}
        onClose={onClose}
        className="office-person-pane office-person--task"
      >
        <PersonStyles />
        <Styles href={profileCss} />
        {task === "history" ? (
          <PastSharpenings data={data} />
        ) : (
          <CancellableReservations data={data} name={name} />
        )}
      </OfficePane>
    );
  return (
    <FormLayer.Provider value={PaneForm}>
      <ProfileFormStyles />
      <Styles href={profileCss} />
      <TitleContext.Provider value={title}>
        {task === "phone" && person.contact ? (
          <ManagerPhone {...editor} self={person.mine} />
        ) : task === "edit" && person.operator ? (
          <EditProfile
            {...editor}
            teamOn={person.teamOn}
            sharpening={person.sharpening}
          />
        ) : task === "hollow" && person.sharpening ? (
          <Preference {...editor} />
        ) : null}
      </TitleContext.Provider>
    </FormLayer.Provider>
  );
}
