import { Link, useBlocker } from "@tanstack/react-router";
import {
  Fragment,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  ConfirmDialog,
  Form,
  Group,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../../src/core/player-paths";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { clubCrest } from "../../brand/crest";
import { appHref, embedded, framed } from "../../client";
import { hollowWords } from "../../hollows/blade";
import { keptOf } from "../../parts/season/log";
import { positionWords } from "../../parts/season/person";
import { showPhone } from "../../profile-phone";
import { SideLink } from "../../shell/area";
import { type Leaving as Leave, Task } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Crest, RingImage } from "../../ui";
import { useWorkspace } from "../../workspace";
import type { PlayerMe, Read } from "./api";
import { Claims } from "./claim";
import { useNeedsSignal } from "./next/signal";
import { usePositions } from "./positions";
import registerCss from "./register.css?url";
import { FORM, RegistrationFoot, useRegistration } from "./registration";
import { RecordFacts } from "./season-tasks";
import settingsCss from "./settings.css?url";
import { usePhone } from "./settings-phone";
import { clubSearch } from "./shared";
import { useSuspension } from "./suspension";
import { profileTeams } from "./teams";
import { TrainingLink } from "./training-link";

/** What is typed into the name form, for the sweater beside it. */
export type Draft = { name: string; number: string };
type Tool = {
  me: Read<PlayerMe>;
  /** Something is typed in it that is not saved. */
  onUnsaved(unsaved: boolean): void;
  onDraft(draft?: Draft): void;
  done(): void;
  onClose(): void;
  leaving: Ref<Leave>;
};
type Named = "identity" | "positions" | "phone" | "hollow";

const LINKS = { lead: true };
/** The four forms are one: what it asks, who sees it, and Save at the same place. */
const EDIT = "stride-me__edit";

function Discard({
  onConfirm,
  onClose,
}: {
  onConfirm(): void;
  onClose(): void;
}) {
  return (
    <ConfirmDialog
      title="Discard changes?"
      tone="danger"
      confirm="Discard"
      cancel="Keep editing"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

/** Leaving the page, or changing server, with something typed is asked about first. */
function Leaving({ unsaved }: { unsaved: boolean }) {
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
      <Discard onConfirm={question.proceed} onClose={question.reset} />
    )
  );
}

function useDraft(
  { name, number, needsNumber }: ReturnType<typeof useRegistration>,
  onDraft: Tool["onDraft"],
) {
  const typed = needsNumber ? number : "";
  useEffect(() => onDraft({ name, number: typed }), [name, typed, onDraft]);
  useEffect(() => () => onDraft(undefined), [onDraft]);
}

function useUnsaved(unsaved: boolean, onUnsaved: Tool["onUnsaved"]) {
  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);
  useEffect(() => () => onUnsaved(false), [onUnsaved]);
}

/** What somebody who is not registered yet gets. */
export function Register({
  me,
  done,
  onDraft,
}: Pick<Tool, "me" | "done" | "onDraft">) {
  const form = useRegistration(me);
  useDraft(form, onDraft);
  const name = useId();
  return (
    <>
      <Styles href={registerCss} />
      <section
        className={`stride-me__open stride-register ${form.stale ? "stride-register--stale" : ""}`}
      >
        <h2 id={name} className="sr-only">
          Register
        </h2>
        <Form
          id={FORM}
          aria-labelledby={name}
          className="stride-register__form"
          onSubmitCapture={form.check}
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
            <p className="field-hint">{form.seen}</p>
          </div>
          <div className="stride-register__foot">
            <RegistrationFoot form={form} label="Register" />
          </div>
        </Form>
        <Leaving unsaved={form.unsaved && !form.working} />
      </section>
    </>
  );
}

/** The name and number, or the hollow: each saved with the other as it is. */
function Identity({
  part,
  title,
  me,
  onUnsaved,
  onDraft,
  done,
  ...task
}: Tool & { part: "identity" | "hollow"; title: string }) {
  const form = useRegistration(me, part);
  useDraft(form, onDraft);
  useUnsaved(form.unsaved && !form.working, onUnsaved);
  return (
    <Task
      {...task}
      title={title}
      paint="accent"
      className={EDIT}
      busy={form.working}
      unsaved={form.unsaved}
      footer={<RegistrationFoot form={form} label="Save" />}
    >
      <Form
        id={FORM}
        aria-label={title}
        className="stride-register__form"
        onSubmitCapture={form.check}
        onSubmit={(event) => {
          event.preventDefault();
          if (!form.unsaved && !form.stale && !form.working) return done();
          void form.save().then((said) => {
            if (!said) return;
            said();
            done();
          });
        }}
      >
        {form.asksIdentity && (
          <div className="stride-register__form">
            {form.identity}
            <p className="field-hint">
              {form.readers} see your name and number.
            </p>
          </div>
        )}
        {part === "hollow" && (
          <div className="stride-me__only">
            {form.hollow}
            <p className="field-hint">Sharpeners see your hollow.</p>
          </div>
        )}
        {form.discordMessages}
      </Form>
    </Task>
  );
}

function Phone({ me, onUnsaved, onDraft: _, done, ...task }: Tool) {
  const phone = usePhone(me);
  const noSignal = useNeedsSignal("Saving needs a signal");
  const form = useId();
  useUnsaved(phone.unsaved && !phone.busy, onUnsaved);
  const send = async () => {
    const said = await phone.send(phone.value);
    if (!said) return phone.focus();
    said();
    done();
  };
  return (
    <Task
      {...task}
      title="Phone"
      paint="accent"
      className={EDIT}
      busy={phone.busy}
      unsaved={phone.unsaved}
      footer={
        <Button
          type="submit"
          form={form}
          variant="primary"
          size="big"
          wide
          blocked={noSignal}
          disabled={phone.busy}
        >
          Save
        </Button>
      }
    >
      <Form
        id={form}
        aria-label="Phone"
        className="stride-register__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (phone.busy) return;
          if (!phone.unsaved && phone.value) return done();
          // Taking a number away is asked about, and the answer goes on with this Save.
          if (phone.check(() => void send())) void send();
        }}
      >
        <div className="stride-me__phone stride-me__only">
          {phone.field}
          {phone.problem}
          {phone.foot}
        </div>
      </Form>
      {phone.dialog}
    </Task>
  );
}

function Plays({ me, onUnsaved, onDraft: _, done, ...task }: Tool) {
  const positions = usePositions(me);
  const noSignal = useNeedsSignal("Saving needs a signal");
  const form = useId();
  useUnsaved(positions.unsaved && !positions.busy, onUnsaved);
  return (
    <Task
      {...task}
      title="Positions"
      paint="accent"
      className={EDIT}
      busy={positions.busy}
      unsaved={positions.unsaved}
      footer={
        <Button
          type="submit"
          form={form}
          variant="primary"
          size="big"
          wide
          blocked={noSignal}
          working={positions.busy}
        >
          Save
        </Button>
      }
    >
      <Form
        id={form}
        aria-label="Positions"
        className="stride-register__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (positions.busy) return;
          if (!positions.unsaved) return done();
          void positions.save().then((said) => {
            if (!said) return;
            said();
            done();
          });
        }}
      >
        <div>{positions.field}</div>
      </Form>
    </Task>
  );
}

/** One group: a line with what it holds now. It is changed beside the page. */
function Part({
  name,
  value,
  open,
  focus,
  onOpen,
}: {
  name: string;
  value?: ReactNode;
  open: boolean;
  /** The first line takes the focus after registering. */
  focus: boolean;
  onOpen(): void;
}) {
  const row = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focus) row.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <section className="stride-me__row">
      <button ref={row} type="button" aria-expanded={open} onClick={onOpen}>
        <span>
          <b>{name}</b>
          {value && <small>{value}</small>}
        </span>
        <em className={buttonClass({})}>{value ? "Edit" : "Add"}</em>
      </button>
    </section>
  );
}

/** What a person can change, one group at a time. */
export function Groups({
  me,
  season,
  arrived,
  onDraft,
  saved,
}: {
  me: Read<PlayerMe>;
  season?: boolean;
  arrived: boolean;
  onDraft: Tool["onDraft"];
  saved?(): void;
}) {
  const scope = useWorkspace();
  const suspension = useSuspension(me);
  // What a roster holds is shown only where there is one.
  const roster = moduleOn(scope, "team") && me.personId;
  // Who has just registered is asked for the positions in the same visit.
  const [open, setOpen] = useState<Named | undefined>(
    arrived && roster && !positionWords(me) ? "positions" : undefined,
  );
  const [unsaved, setUnsaved] = useState(false);
  const leaving = useRef<Leave>(null);
  const close = () => setOpen(undefined);
  const go = (to: Named) => {
    if (to === open) return;
    if (open && leaving.current) leaving.current(() => setOpen(to));
    else setOpen(to);
  };
  const tool: Tool = {
    me,
    onUnsaved: setUnsaved,
    onDraft,
    onClose: close,
    leaving,
    done: () => {
      saved?.();
      close();
    },
  };
  const { registration } = me;
  const ring = HOLLOW_CATALOG.find(({ id }) => id === registration.hollow);
  const hollow =
    (ring && hollowWords(ring.label)) ??
    registration.hollows.find(({ id }) => id === registration.hollow)?.label;
  const own = !registration.memberships?.length && registration.number;
  const parts: {
    id: Named;
    name: string;
    value?: ReactNode;
    show: unknown;
    body(): ReactNode;
  }[] = [
    {
      id: "identity",
      name: "Name and number",
      value: [registration.name || me.name, own].filter(Boolean).join(", "),
      show: true,
      body: () => (
        <Identity {...tool} part="identity" title="Name and number" />
      ),
    },
    {
      id: "positions",
      name: "Positions",
      value: positionWords(me),
      show: roster,
      body: () => <Plays {...tool} />,
    },
    {
      id: "phone",
      name: "Phone",
      value: showPhone(me.phone ?? null),
      show: roster,
      body: () => <Phone {...tool} />,
    },
    {
      id: "hollow",
      name: "Hollow",
      value: hollow && (
        <>
          {ring && <RingImage ring={ring} size={20} />}
          {hollow}
        </>
      ),
      show: moduleOn(scope, "sharpening"),
      body: () => <Identity {...tool} part="hollow" title="Hollow" />,
    },
  ];
  const kept = keptOf(me.stats);
  const record =
    moduleOn(scope, "team") &&
    (suspension.rows.length > 0 ||
      !!kept?.pim ||
      !!kept?.of ||
      !!kept?.played ||
      !!me.discipline?.threePenalty ||
      !!me.discipline?.majors);
  // A team under the name leads to its training from there.
  const told = new Set(profileTeams(me).map(({ id }) => id));
  const untold = me.teams.filter(({ id }) => !told.has(id));
  // On Home the account is in the header, beside the number.
  const account = season && (embedded || !framed);
  // Without the team module no menu of Stride's need be in reach: the skates are led to.
  const skates =
    moduleOn(scope, "sharpening") && !moduleOn(scope, "team")
      ? playerPaths.sharpening
      : undefined;
  return (
    <>
      <Styles href={registerCss} />
      <Styles href={settingsCss} />
      <Claims person={me} />
      <div className="stride-me__groups">
        {parts.map(
          ({ id, name, value, show }) =>
            !!show && (
              <Part
                key={id}
                name={name}
                value={value}
                open={open === id}
                focus={arrived && !open && id === "identity"}
                onOpen={() => go(id)}
              />
            ),
        )}
      </div>
      <Fragment key={open}>
        {parts.find(({ id }) => id === open)?.body()}
      </Fragment>
      {untold.length > 0 && (
        <Group name="Training">
          <RowList label="Training" cells={LINKS}>
            {untold.map((team) => (
              <ListRow
                key={team.id}
                lead={<Crest team={clubCrest(team)} size={32} decorative />}
                open={
                  <TrainingLink
                    team={team.id}
                    guild={scope.guild}
                    season={season}
                  />
                }
                name={team.name}
                meta={team.hone === "plus" ? "Personal coaching" : undefined}
              />
            ))}
          </RowList>
        </Group>
      )}
      {(skates || account) && (
        <RowList className="stride-me__links" label="More" cells={LINKS}>
          {skates && (
            <ListRow
              lead={<Sign of="skates" />}
              open={
                season ? (
                  <Link to={skates} search={clubSearch(scope.guild)} />
                ) : (
                  // biome-ignore lint/a11y/useAnchorContent: the row puts its name in it
                  <a
                    href={appHref(
                      `${skates}?${new URLSearchParams({ guild: scope.guild })}`,
                    )}
                  />
                )
              }
              name="My skates"
            />
          )}
          {account && (
            <ListRow
              lead={<Sign of="account" />}
              open={<SideLink side="account" />}
              name="Account"
            />
          )}
        </RowList>
      )}
      {record && (
        <Group name="Record">
          <RecordFacts person={me} suspension={suspension} />
        </Group>
      )}
      <Leaving unsaved={unsaved} />
      {suspension.dialog}
    </>
  );
}
