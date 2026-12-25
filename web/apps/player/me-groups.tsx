import { Link, useBlocker } from "@tanstack/react-router";
import { KeyRound, Route, X } from "lucide-react";
import {
  type ReactNode,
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
import { paintProps } from "../../../packages/ui/src/paint";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../../src/core/player-paths";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { appHref, embedded, framed } from "../../client";
import { keptOf } from "../../parts/season/log";
import { positionWords } from "../../parts/season/person";
import { showPhone } from "../../profile-phone";
import { SideLink } from "../../shell/area";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { RingImage } from "../../ui";
import { useWorkspace } from "../../workspace";
import { HoneLink } from "../hone/entry";
import { HoneMark } from "../hone/mark";
import type { PlayerMe, Read } from "./api";
import { Claims } from "./claim";
import { useNeedsSignal } from "./next/signal";
import { Positions } from "./positions";
import registerCss from "./register.css?url";
import { FORM, RegistrationFoot, useRegistration } from "./registration";
import { RecordFacts } from "./season-tasks";
import settingsCss from "./settings.css?url";
import { usePhone } from "./settings-phone";
import { clubSearch } from "./shared";
import { useSuspension } from "./suspension";

/** What is typed into the name form, for the sweater beside it. */
export type Draft = { name: string; number: string };
/** What an open group says of itself: it has something typed, or it is sending. */
type Work = "typed" | "sending" | undefined;
type Tool = {
  me: Read<PlayerMe>;
  onWork(work: Work): void;
  onDraft(draft?: Draft): void;
  done(): void;
};
type Named = "identity" | "positions" | "phone" | "hollow";

const LINKS = { lead: true };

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

function useWork(work: Work, onWork: Tool["onWork"]) {
  useEffect(() => onWork(work), [work, onWork]);
  useEffect(() => () => onWork(undefined), [onWork]);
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
        <header {...paintProps("accent")}>
          <h2 id={name}>Register</h2>
        </header>
        <Form
          id={FORM}
          aria-labelledby={name}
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
            <p className="field-hint">{form.seen}</p>
          </div>
          {form.failure}
          <RegistrationFoot form={form} label="Register" />
        </Form>
        <Leaving unsaved={form.unsaved && !form.working} />
      </section>
    </>
  );
}

/** The name and number, or the hollow: each saved with the other as it is. */
function Identity({
  part,
  labelled,
  me,
  onWork,
  onDraft,
  done,
}: Tool & { part: "identity" | "hollow"; labelled: string }) {
  const form = useRegistration(me, part);
  useDraft(form, onDraft);
  useWork(
    form.working ? "sending" : form.unsaved ? "typed" : undefined,
    onWork,
  );
  return (
    <Form
      id={FORM}
      aria-labelledby={labelled}
      className="stride-register__form"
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
          <p className="field-hint">{form.readers} see your name and number.</p>
        </div>
      )}
      {part === "hollow" && (
        <div>
          {form.hollow}
          <p className="field-hint">Sharpeners see your hollow.</p>
        </div>
      )}
      {form.discordMessages}
      {form.failure}
      <RegistrationFoot form={form} label="Save" />
    </Form>
  );
}

function Phone({ labelled, me, onWork, done }: Tool & { labelled: string }) {
  const phone = usePhone(me);
  const noSignal = useNeedsSignal("Saving needs a signal");
  useWork(phone.busy ? "sending" : phone.unsaved ? "typed" : undefined, onWork);
  const send = async () => {
    const said = await phone.send(phone.value);
    if (!said) return phone.focus();
    said();
    done();
  };
  return (
    <>
      <Form
        aria-labelledby={labelled}
        className="stride-register__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (phone.busy) return;
          if (!phone.unsaved) return done();
          // Taking a number away is asked about, and the answer goes on with this Save.
          if (phone.check(() => void send())) void send();
        }}
      >
        <div className="stride-me__phone">
          {phone.field}
          {phone.problem}
          {phone.foot}
        </div>
        <Button
          type="submit"
          variant="primary"
          size="big"
          wide
          blocked={noSignal}
          disabled={phone.busy}
        >
          Save
        </Button>
      </Form>
      {phone.dialog}
    </>
  );
}

/** Each choice is saved as it is made. Only one that lacks a 1st choice waits. */
function Plays({ me, onWork }: Tool) {
  const [choosing, setChoosing] = useState(false);
  useWork(choosing ? "typed" : undefined, onWork);
  return <Positions data={me} onUnsaved={setChoosing} />;
}

/** One group: a line with what it holds now, or in its place the form that changes it. */
function Part({
  name,
  value,
  open,
  focus,
  onOpen,
  onClose,
  children,
}: {
  name: string;
  value?: ReactNode;
  open: boolean;
  /** It takes the focus as it stands: closed again, or first after registering. */
  focus: boolean;
  onOpen(): void;
  onClose(): void;
  children(labelled: string): ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open && !focus) return;
    const at = root.current?.querySelector<HTMLElement>(
      open
        ? ".stride-me__fields :is(input, select, button):not(:disabled)"
        : "button",
    );
    at?.focus({ preventScroll: !open });
  }, [open, focus]);
  return (
    <section ref={root} className={open ? "stride-me__open" : "stride-me__row"}>
      {open ? (
        <>
          <header {...paintProps("accent")}>
            <h2 id={id}>{name}</h2>
            <button
              type="button"
              aria-label={`Close ${name.toLowerCase()}`}
              onClick={onClose}
            >
              <X aria-hidden />
            </button>
          </header>
          <div className="stride-me__fields">{children(id)}</div>
        </>
      ) : (
        <button type="button" aria-expanded={false} onClick={onOpen}>
          <span>
            <b>{name}</b>
            {value && <small>{value}</small>}
          </span>
          <em>{value ? "Edit" : "Add"}</em>
        </button>
      )}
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
  const [open, setOpen] = useState<Named>();
  const [last, setLast] = useState<Named | undefined>(
    arrived ? "identity" : undefined,
  );
  const [work, setWork] = useState<Work>();
  const [asking, setAsking] = useState<{ to?: Named }>();
  const turn = (to?: Named) => {
    setAsking(undefined);
    setLast(to ? undefined : open);
    setOpen(to);
  };
  const go = (to?: Named) => {
    if (work === "sending") return;
    if (work) setAsking({ to });
    else turn(to);
  };
  const tool: Tool = {
    me,
    onWork: setWork,
    onDraft,
    done: () => {
      saved?.();
      turn();
    },
  };
  const { registration } = me;
  const ring = HOLLOW_CATALOG.find(({ id }) => id === registration.hollow);
  const hollow =
    ring?.label ??
    registration.hollows.find(({ id }) => id === registration.hollow)?.label;
  const own = !registration.memberships?.length && registration.number;
  // What a roster holds is shown only where there is one.
  const roster = moduleOn(scope, "team") && me.personId;
  const parts: {
    id: Named;
    name: string;
    value?: ReactNode;
    show: unknown;
    body(labelled: string): ReactNode;
  }[] = [
    {
      id: "identity",
      name: "Name and number",
      value: [registration.name || me.name, own].filter(Boolean).join(", "),
      show: true,
      body: (id) => <Identity {...tool} part="identity" labelled={id} />,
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
      body: (id) => <Phone {...tool} labelled={id} />,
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
      body: (id) => <Identity {...tool} part="hollow" labelled={id} />,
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
  const account = season ? embedded || !framed : !framed;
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
          ({ id, name, value, show, body }) =>
            !!show && (
              <Part
                key={id}
                name={name}
                value={value}
                open={open === id}
                focus={!open && last === id}
                onOpen={() => go(id)}
                onClose={() => go()}
              >
                {body}
              </Part>
            ),
        )}
      </div>
      {(skates || me.teams.length > 0 || account) && (
        <Group name="More">
          <RowList label="More" cells={LINKS}>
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
            {me.teams.map((team) => (
              <ListRow
                key={team.id}
                lead={
                  team.hone === "plus" ? (
                    <HoneMark plus />
                  ) : (
                    <Route aria-hidden />
                  )
                }
                open={
                  season ? (
                    <HoneLink team={team.id} section="hub">
                      {null}
                    </HoneLink>
                  ) : (
                    // biome-ignore lint/a11y/useAnchorContent: the row puts its name in it
                    <a
                      href={appHref(
                        `${playerPaths.hone}?${new URLSearchParams({ guild: scope.guild, team: team.id, section: "hub" })}`,
                      )}
                    />
                  )
                }
                name={team.hone === "plus" ? "Personal coaching" : "Training"}
                meta={me.teams.length > 1 ? team.name : undefined}
              />
            ))}
            {account && (
              <ListRow
                lead={<KeyRound aria-hidden />}
                open={<SideLink side="account" />}
                name="Sign-in and account"
              />
            )}
          </RowList>
        </Group>
      )}
      {record && (
        <Group name="Suspensions">
          <RecordFacts person={me} suspension={suspension} />
        </Group>
      )}
      <Leaving unsaved={work === "typed"} />
      {asking && (
        <Discard
          onConfirm={() => turn(asking.to)}
          onClose={() => setAsking(undefined)}
        />
      )}
      {suspension.dialog}
    </>
  );
}
