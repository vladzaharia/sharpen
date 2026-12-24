import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import {
  ConfirmDialog,
  Failure,
  Form,
  Group,
  Sweater,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { MY_PROFILE, MY_SEASON } from "../../../src/copy";
import { playerPaths } from "../../../src/core/player-paths";
import { keptOf } from "../../parts/season/log";
import { lookOf } from "../../parts/season/look";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerMe, type Read } from "./api";
import teamsCss from "./css/profile.css?url";
import { usePlayerIdentity } from "./identity";
import { Positions } from "./positions";
import { saveSheet } from "./profile-save";
import sheetCss from "./profile-sheet.css?url";
import { PlayerTeams } from "./profile-teams";
import registerCss from "./register.css?url";
import { FORM, RegistrationFoot, useRegistration } from "./registration";
import seasonCss from "./season.css?url";
import { RecordFacts } from "./season-tasks";
import settingsCss from "./settings.css?url";
import { usePhone } from "./settings-phone";
import { clubSearch, useProfileWrite } from "./shared";
import { useSuspension } from "./suspension";
import { profileTeams } from "./teams";

/** A save went through. */
type Saved = { saved?(): void };
type Page = Saved & {
  /** The way to My season, where this page shares its host with it. */
  season?: boolean;
};

/** What a person sets about themselves, as a page: in Stride, and in Home's frame. */
export function MyProfile({ saved, season }: Page) {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  const { reload } = useProfileWrite();
  // Every save starts the page over from what the server now holds.
  const [saves, setSaves] = useState(0);
  const done = () => {
    saved?.();
    void reload().then(() => setSaves((was) => was + 1));
  };
  return (
    <>
      <Styles href={registerCss} />
      <Styles href={settingsCss} />
      <Styles href={seasonCss} />
      <Styles href={teamsCss} />
      <Styles href={sheetCss} />
      {!me.data ? (
        me.isError || me.isPaused ? (
          <Failure
            error={me.error ?? new Error("Profile unavailable offline.")}
            retry={() => void me.refetch()}
          />
        ) : (
          <span className="sr-only" role="status">
            Loading
          </span>
        )
      ) : me.data.registered ? (
        <Profile
          key={`${guild}:${saves}`}
          me={me.data}
          done={done}
          season={season}
        />
      ) : (
        <Register key={guild} me={me.data} done={done} />
      )}
    </>
  );
}

/** Leaving the page, or changing server, with something typed is asked about first. */
function Discard({ unsaved }: { unsaved: boolean }) {
  const question = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      unsaved &&
      (current.pathname !== next.pathname ||
        (current.search as { guild?: string }).guild !==
          (next.search as { guild?: string }).guild),
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });
  return (
    question.status === "blocked" && (
      <ConfirmDialog
        title="Discard changes?"
        tone="danger"
        confirm="Discard"
        onConfirm={question.proceed}
        onClose={question.reset}
      />
    )
  );
}

/** What somebody who is not registered yet gets. */
function Register({ me, done }: { me: PlayerMe; done(): void }) {
  const form = useRegistration(me);
  return (
    <div
      className={`stride-profile-sheet stride-register ${form.stale ? "stride-register--stale" : ""}`}
    >
      <Form
        id={FORM}
        aria-label="Register"
        className="stride-register__form"
        onSubmit={(event) => {
          event.preventDefault();
          void form.save().then((said) => {
            if (!said) return;
            said();
            done();
          });
        }}
      >
        {form.identity}
        <div>
          {form.hollow}
          <p className="field-hint">
            Teammates see your name and number.
            {form.sharpening ? " Sharpeners see your hollow." : null}
          </p>
        </div>
        {form.failure}
        <RegistrationFoot form={form} label="Register" />
      </Form>
      <Discard unsaved={form.unsaved && !form.working} />
    </div>
  );
}

function Profile({
  me,
  done,
  season,
}: {
  me: Read<PlayerMe>;
  done(): void;
  season?: boolean;
}) {
  const { guild } = useWorkspace();
  const form = useRegistration(me);
  const phone = usePhone(me);
  const suspension = useSuspension(me);
  const { preferredTeamId } = usePlayerIdentity();
  const teams = profileTeams(me);
  const team = teams.find(({ id }) => id === preferredTeamId) ?? teams[0];
  const look = lookOf(team, true);
  const name = form.name.trim() || me.name;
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
      close: done,
      phoneRefused: phone.focus,
      positions: () =>
        positions.current
          ?.querySelector<HTMLElement>(".stride-settings__ranks button")
          ?.focus(),
    });
  };

  return (
    <div
      className={`stride-profile-sheet stride-register ${form.stale ? "stride-register--stale" : ""}`}
    >
      <div className="stride-profile-sheet__who">
        <div className="stride-profile-sheet__head" {...paintProps(look.hero)}>
          <Sweater
            number={number}
            name={name?.split(" ")[0]}
            label={[name, number].filter(Boolean).join(", ")}
            colors={look.dark}
          />
          <p className="stride-profile-sheet__name">
            <b>{name}</b>
          </p>
        </div>
        <PlayerTeams teams={teams} />
        {season && (
          <Link
            to={playerPaths.profile}
            search={clubSearch(guild)}
            className={buttonClass({ size: "big", wide: true })}
          >
            {MY_SEASON}
            <ChevronRight aria-hidden />
          </Link>
        )}
      </div>
      <div className="stride-profile-sheet__changes">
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
            <section
              ref={positions}
              className="stride-profile-sheet__positions"
            >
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
          <RegistrationFoot form={form} label="Save" busy={phone.busy} />
        </Form>
        {record && (
          <Group name="Suspensions">
            <RecordFacts person={me} suspension={suspension} />
          </Group>
        )}
      </div>
      <Discard
        unsaved={
          (form.unsaved || phone.unsaved || choosing) &&
          !form.working &&
          !phone.busy
        }
      />
      {phone.dialog}
      {suspension.dialog}
    </div>
  );
}
