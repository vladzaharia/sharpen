import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type Ref, useRef, useState } from "react";
import { Failure, Form, Group, Sweater } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { MY_PROFILE, MY_SEASON } from "../../../src/copy";
import { keptOf } from "../../parts/season/log";
import { lookOf } from "../../parts/season/look";
import { playerPaths } from "../../routes";
import { type Leaving, Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerMe, type Read } from "./api";
import { usePlayerIdentity } from "./identity";
import { Positions } from "./positions";
import { saveSheet } from "./profile-save";
import sheetCss from "./profile-sheet.css?url";
import registerCss from "./register.css?url";
import {
  FORM,
  RegisterTask,
  RegistrationFoot,
  useRegistration,
} from "./registration";
import seasonCss from "./season.css?url";
import { RecordFacts } from "./season-tasks";
import settingsCss from "./settings.css?url";
import { usePhone } from "./settings-phone";
import { clubSearch } from "./shared";
import { useSuspension } from "./suspension";
import { profileTeams } from "./teams";

/** A frame other than Stride's that draws the sheet. */
export type SheetHost = {
  /** What it is called while the person is being read. */
  title: string;
  fact?: string;
  leaving: Ref<Leaving>;
  /** A save went through. */
  saved(): void;
};
type Props = { onClose: () => void; host?: SheetHost };

/** What a person sets about themselves. It stands over whatever page they are on, so it reads
 * none of that page's fields. */
export function ProfileSheet({ onClose, host }: Props) {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  // Somebody who registers in it keeps the register sheet until it closes.
  const [fresh, setFresh] = useState<boolean>();
  if (me.data && fresh === undefined) setFresh(!me.data.registered);
  if (!me.data)
    return (
      <Task
        title={host?.title ?? MY_PROFILE}
        paint="steel"
        fact={host?.fact}
        leaving={host?.leaving}
        onClose={onClose}
      >
        {me.isError || me.isPaused ? (
          <Failure
            error={me.error ?? new Error("Profile unavailable offline.")}
            retry={() => void me.refetch()}
          />
        ) : (
          <span className="sr-only" role="status">
            Loading
          </span>
        )}
      </Task>
    );
  return fresh ? (
    <RegisterTask me={me.data} onClose={onClose} host={host} />
  ) : (
    <Profile key={guild} me={me.data} onClose={onClose} host={host} />
  );
}

function Profile({ me, onClose, host }: Props & { me: Read<PlayerMe> }) {
  const { guild } = useWorkspace();
  const form = useRegistration(me);
  const phone = usePhone(me);
  const suspension = useSuspension(me);
  const { preferredTeamId } = usePlayerIdentity();
  const teams = profileTeams(me);
  const team = teams.find(({ id }) => id === preferredTeamId) ?? teams[0];
  const look = lookOf(team, true);
  const name = form.name.trim() || me.registration.name;
  const number = form.needsNumber
    ? form.number
    : (team?.numeral ?? me.registration.number ?? "");
  const kept = keptOf(me.stats);
  const record =
    suspension.rows.length > 0 ||
    !!kept?.pim ||
    !!kept?.of ||
    !!kept?.played ||
    !!me.discipline?.threePenalty ||
    !!me.discipline?.majors;

  // Positions still waiting for a 1st choice are unsaved too.
  const [choosing, setChoosing] = useState(false);
  const positions = useRef<HTMLElement>(null);

  /** One Save for what is typed. Both are checked before either is sent. */
  const save = () => {
    if (form.working || phone.busy || form.stale) return;
    void saveSheet(form, phone, {
      choosing,
      close: () => {
        host?.saved();
        onClose();
      },
      phoneRefused: phone.focus,
      positions: () =>
        positions.current
          ?.querySelector<HTMLElement>(".stride-settings__ranks button")
          ?.focus(),
    });
  };

  return (
    <Task
      title={host?.title ?? MY_PROFILE}
      paint={look.hero}
      className={`stride-register stride-profile-sheet ${form.stale ? "stride-register--stale" : ""}`}
      onClose={onClose}
      fact={host?.fact}
      leaving={host?.leaving}
      busy={form.working || phone.busy}
      unsaved={form.unsaved || phone.unsaved || choosing}
      footer={<RegistrationFoot form={form} label="Save" busy={phone.busy} />}
    >
      <Styles href={registerCss} />
      <Styles href={settingsCss} />
      <Styles href={seasonCss} />
      <Styles href={sheetCss} />
      <div className="stride-profile-sheet__head" {...paintProps(look.hero)}>
        <Sweater
          number={number}
          name={name?.split(" ")[0]}
          label={[name, number].filter(Boolean).join(", ")}
          colors={look.dark}
        />
        <p className="stride-profile-sheet__name">
          <b>{name}</b>
          {team && <span>{team.name}</span>}
        </p>
      </div>
      <Form
        id={FORM}
        aria-label={MY_PROFILE}
        className="stride-register__form stride-profile-sheet__form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {form.identity}
        {me.personId && (
          <section ref={positions} className="stride-profile-sheet__positions">
            <Positions data={me} onUnsaved={setChoosing} />
          </section>
        )}
        {me.personId && (
          <div className="stride-profile-sheet__phone">
            {phone.field}
            {phone.problem}
            {phone.foot}
          </div>
        )}
        {form.hollow}
        {form.failure}
      </Form>
      {record && (
        <Group name="Discipline">
          <RecordFacts person={me} suspension={suspension} />
        </Group>
      )}
      {!host && (
        <Link
          to={playerPaths.profile}
          search={clubSearch(guild)}
          className={buttonClass({ size: "big", wide: true })}
        >
          {MY_SEASON}
          <ChevronRight aria-hidden />
        </Link>
      )}
      {phone.dialog}
      {suspension.dialog}
    </Task>
  );
}
