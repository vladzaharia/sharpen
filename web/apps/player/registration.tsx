import { useNavigate } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Crest,
  Form,
  Refusal,
  SelectField,
  Sweater,
  Switch,
  TextField,
} from "../../../packages/ui/src";
import {
  DISCORD_MESSAGES,
  DISCORD_MESSAGES_SEEN,
  JOIN_ASK_TEAM,
  PICK_TEAM,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../../src/core/player-paths";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { clubCrest } from "../../brand";
import { lookOf } from "../../parts/season/look";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { RingImage } from "../../ui";
import { useWorkspace } from "../../workspace";
import type { PlayerMe } from "./api";
import { useNeedsSignal } from "./next/signal";
import registerCss from "./register.css?url";
import { clubSearch, useProfileWrite } from "./shared";
import { profileTeams } from "./teams";
import { useJoin } from "./use-join";

const CUSTOM = "custom";
const NONE = "none";
export const FORM = "player-register";
const listOf = new Intl.ListFormat("en", { type: "conjunction" });
/** The fields that can be refused, by this page or by the server. */
type Fault = "name" | "number" | "teamId" | "customTeam" | "hollow";
const FAULTS: Fault[] = ["name", "number", "teamId", "customTeam", "hollow"];

/** Locked numbers are checked against the current roster by the same transaction as the save. */
export function useRegistration(
  me: PlayerMe,
  /** What this form edits. The rest goes along as it is saved now. */
  part: "all" | "identity" | "hollow" = "all",
) {
  const { busy, write, reload } = useProfileWrite();
  const scope = useWorkspace();
  const sharpening = moduleOn(scope, "sharpening");
  const teamOn = moduleOn(scope, "team");
  const noSignal = useNeedsSignal(
    me.registered ? "Saving needs a signal" : "Registering needs a signal",
  );
  const saved = me.registration;
  const memberships = saved.memberships ?? [];
  const expectedMemberships = memberships.map(({ id, numeral }) => ({
    id,
    numeral,
  }));
  const signature = JSON.stringify(expectedMemberships);
  const [reviewed, setReviewed] = useState(signature);
  const [refreshing, setRefreshing] = useState(false);
  const [sent, setSent] = useState(false);
  const stale = !sent && reviewed !== signature;
  const needsTeam = !memberships.length;
  const unnumbered = memberships.filter((team) => !team.numeral);
  const needsNumber = needsTeam || !!unnumbered.length;
  const [name, setName] = useState(saved.name);
  const [number, setNumber] = useState(saved.number);
  // A club with teams of its own asks for one of them first.
  const [first] = useState(
    () =>
      saved.teamId ??
      (me.registered || saved.customTeam || !saved.teams.length
        ? CUSTOM
        : saved.teams.length === 1 && saved.teams[0]
          ? saved.teams[0].id
          : ""),
  );
  const [team, setTeam] = useState(first);
  const missing =
    team !== CUSTOM && !saved.teams.some((row) => row.id === team);
  // A team that is gone leaves the choice empty rather than turning into Other. Without the
  // team module nothing is chosen: what is saved goes along, and a team that is gone is dropped.
  const gone = needsTeam && teamOn && missing && !!team;
  const selected = gone ? "" : !teamOn && missing ? CUSTOM : team;
  const [custom, setCustom] = useState(saved.customTeam);
  const [hollow, setHollow] = useState(saved.hollow ?? NONE);
  const savedMessages = me.prefs?.discordMessages !== false;
  const [messages, setMessages] = useState(savedMessages);
  /* Teammates are the Team module's; only Edit profile asks. */
  const asksMessages = part === "identity" && teamOn;
  const [failure, setFailure] = useState<string>();
  const [faults, setFaults] = useState<Partial<Record<Fault, string>>>({});
  const clear = (field: Fault) =>
    setFaults((was) => (was[field] ? { ...was, [field]: undefined } : was));
  const nameField = useRef<HTMLInputElement>(null);
  const numberField = useRef<HTMLInputElement>(null);
  const teamField = useRef<HTMLInputElement>(null);
  /** The first field that lacks something: it is asked for. */
  const fault = FAULTS.find((field) => faults[field]);
  // The field is asked for once per press, never while somebody types in another.
  const [pressed, setPressed] = useState(0);
  const at = useRef(fault);
  at.current = fault;
  useEffect(() => {
    const field = at.current;
    // The team's choice has no ref: the form itself takes the person to it.
    if (!pressed || !field || field === "hollow" || field === "teamId") return;
    ({ name: nameField, number: numberField, customTeam: teamField })[
      field
    ].current?.focus();
  }, [pressed]);
  const refuse = (next: typeof faults) => {
    setFaults(next);
    setPressed((n) => n + 1);
  };
  const working = busy !== null || refreshing;
  const teams = profileTeams(me);
  // A hollow is saved with the name and number, so what they still lack is asked for with it.
  const asksIdentity =
    part !== "hollow" ||
    stale ||
    gone ||
    !saved.name.trim() ||
    (needsNumber && !saved.number.trim());

  const review = () => {
    setReviewed(signature);
    setFailure(undefined);
    (numberField.current ?? nameField.current)?.focus();
  };
  const asksTeamName = needsTeam && teamOn && selected === CUSTOM;
  const wrong = () => ({
    ...(asksIdentity && !name.trim() ? { name: "Enter a name" } : {}),
    ...(asksIdentity && needsNumber && !/^\d{1,2}$/.test(number.trim())
      ? { number: "Enter a number" }
      : {}),
    ...(asksIdentity && needsTeam && teamOn && !selected && !gone
      ? { teamId: PICK_TEAM }
      : {}),
    ...(asksIdentity && asksTeamName && !me.registered && !custom.trim()
      ? { customTeam: "Enter a team name" }
      : {}),
  });
  /** What differs from what is saved, in the words of its field. */
  const changed = [
    { field: "name", word: "Name", is: name !== saved.name },
    { field: "number", word: "Number", is: number !== saved.number },
    {
      field: "customTeam",
      word: "Team",
      is: team !== first || custom !== saved.customTeam,
    },
    { field: "hollow", word: "Hollow", is: hollow !== (saved.hollow ?? NONE) },
    {
      field: "discordMessages",
      word: DISCORD_MESSAGES,
      is: asksMessages && messages !== savedMessages,
    },
  ].filter(({ is }) => is);
  /** Sends what was typed. What says so, when it took. */
  const save = async () => {
    if (working || stale || gone || Object.keys(wrong()).length) return;
    setFailure(undefined);
    setSent(true);
    const news = changed;
    const outcome = await write(
      "register",
      "register",
      {
        name: name.trim(),
        expectedMemberships,
        ...(needsNumber ? { number: number.trim() } : {}),
        ...(needsTeam ? { teamId: selected } : {}),
        ...(needsTeam && selected === CUSTOM
          ? { customTeam: custom.trim() }
          : {}),
        ...(asksMessages ? { discordMessages: messages } : {}),
        ...(sharpening
          ? {
              hollow:
                part === "identity"
                  ? saved.hollow
                  : hollow === NONE
                    ? null
                    : hollow,
            }
          : {}),
      },
      { inlineFailure: true, waitForRead: true },
    );
    if (!outcome.ok) setSent(false);
    if (outcome.ok)
      return () =>
        outcome.notify(
          !me.registered
            ? "Registered"
            : `${news.length === 1 ? news[0]?.word : news.length === 2 && news.every(({ field }) => field === "name" || field === "number") ? "Name and number" : "Profile"} saved`,
        );
    if (outcome.kind === "failed" && outcome.field === "expectedMemberships") {
      setReviewed("");
      setRefreshing(true);
      try {
        await reload();
      } finally {
        setRefreshing(false);
      }
      return;
    }
    // A "no" without a field is about the one that was changed.
    const refused =
      outcome.kind === "failed" &&
      (FAULTS.find((field) => field === outcome.field) ??
        (outcome.status &&
        [400, 409, 422].includes(outcome.status) &&
        news.length === 1
          ? FAULTS.find((field) => field === news[0]?.field)
          : undefined));
    if (refused) refuse({ [refused]: outcome.message });
    else setFailure(outcome.message);
  };

  const readers = teamOn ? "Teammates" : sharpening ? "Sharpeners" : "Managers";
  const numberInput = (
    <div data-tour="player-jersey">
      <TextField
        label={
          needsTeam
            ? "Number"
            : `${listOf.format(unnumbered.map((row) => row.name))} number`
        }
        ref={numberField}
        name="number"
        inputMode="numeric"
        maxLength={2}
        aria-required
        error={faults.number}
        disabled={working}
        value={number}
        onChange={(event) => {
          clear("number");
          setNumber(event.target.value);
        }}
      />
    </div>
  );
  const identity = (
    <>
      <TextField
        label="Name"
        ref={nameField}
        name="name"
        autoComplete="name"
        maxLength={80}
        aria-required
        error={faults.name}
        disabled={working}
        value={name}
        onChange={(event) => {
          clear("name");
          setName(event.target.value);
        }}
      />
      {needsTeam && !teamOn ? (
        numberInput
      ) : needsTeam ? (
        <div className="stride-register__two">
          {numberInput}
          <div data-tour="player-team">
            <SelectField
              label="Team"
              options={[
                ...saved.teams.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                })),
                { value: CUSTOM, label: "Other team" },
              ]}
              value={selected}
              disabled={working}
              onValueChange={(next) => {
                clear("teamId");
                setTeam(next);
              }}
              error={faults.teamId}
              required
              empty="Choose"
            />
          </div>
        </div>
      ) : (
        <div className="stride-register__teams" data-tour="player-memberships">
          {memberships
            .filter((row) => row.numeral)
            .map((row) => (
              <dl key={row.id}>
                <dt>{row.name} number</dt>
                <dd>
                  <Crest
                    team={clubCrest(
                      teams.find(({ id }) => id === row.id) ?? row,
                    )}
                    size={26}
                    decorative
                  />
                  <b>{row.numeral}</b>
                  <small>Set by your Captain</small>
                </dd>
              </dl>
            ))}
          {needsNumber && numberInput}
        </div>
      )}
      {gone && (
        <p className="field-error" role="alert">
          <CircleAlert size={15} aria-hidden />
          Choose a team again.
        </p>
      )}
      {asksTeamName && (
        <TextField
          label="Team name"
          name="customTeam"
          maxLength={80}
          aria-required={!me.registered}
          ref={teamField}
          error={faults.customTeam}
          value={custom}
          disabled={working}
          onChange={(event) => {
            clear("customTeam");
            setCustom(event.target.value);
          }}
        />
      )}
    </>
  );
  return {
    name,
    number,
    needsNumber,
    asksIdentity,
    identity,
    hollow: sharpening && (
      <SelectField
        label="Preferred hollow"
        options={[
          { value: NONE, label: "No preference" },
          ...saved.hollows.map((entry) => {
            const ring = HOLLOW_CATALOG.find((item) => item.id === entry.id);
            return {
              value: entry.id,
              label: entry.label,
              content: ring ? (
                <span className="hollow-value">
                  <RingImage ring={ring} />
                  {entry.label}
                </span>
              ) : undefined,
            };
          }),
        ]}
        value={hollow}
        error={faults.hollow}
        disabled={working}
        onValueChange={(next) => {
          clear("hollow");
          setHollow(next);
        }}
      />
    ),
    sharpening,
    /** Who reads the name and number: the club's teams, else the people who run the club. */
    readers,
    /** The same for a form that asks for the hollow too. */
    seen: !sharpening
      ? `${readers} see your name and number.`
      : teamOn
        ? "Teammates see your name and number. Sharpeners see your hollow."
        : "Sharpeners see your name, number and hollow.",
    /** The line under the fields: who sees them, or in its place a refusal of the whole save.
     * What a field lacks is said under that field. */
    line: (seen: string) => {
      return failure ? (
        <p key="wrong" className="field-error" role="alert">
          <CircleAlert size={15} aria-hidden />
          {failure}
        </p>
      ) : (
        <p key="seen" className="field-hint">
          {seen}
        </p>
      );
    },
    unsaved: changed.length > 0,
    discordMessages: asksMessages && (
      <div>
        <Switch
          label={DISCORD_MESSAGES}
          checked={messages}
          disabled={working}
          onCheckedChange={setMessages}
        />
        <p className="field-hint">{DISCORD_MESSAGES_SEEN}</p>
      </div>
    ),
    working,
    stale,
    noSignal,
    review,
    /** Marks every field that lacks something, before the form is sent. */
    check: () => refuse(wrong()),
    save,
  };
}

/** The foot of both forms: the save, or what has to be looked at first. */
export function RegistrationFoot({
  form,
  label,
  saved = false,
  busy = false,
}: {
  form: ReturnType<typeof useRegistration>;
  label: string;
  /** It stands already: there is something to save once it was changed. */
  saved?: boolean;
  busy?: boolean;
}) {
  return form.stale ? (
    <>
      <Refusal>Your teams changed. Check your jersey number.</Refusal>
      <Button
        key="review"
        variant="primary"
        size="big"
        wide
        disabled={form.working}
        onClick={form.review}
      >
        Review changes
      </Button>
    </>
  ) : (
    <>
      <Button
        key="save"
        type="submit"
        form={FORM}
        variant="primary"
        size="big"
        wide
        blocked={form.noSignal}
        working={form.working}
        disabled={busy || (saved && !form.unsaved && !form.working)}
      >
        {label}
      </Button>
    </>
  );
}

/** What somebody who is not registered yet gets. It ends with the sweater that took the name
 * and the number, and with what comes next. */
export function RegisterTask({
  me,
  onClose,
}: {
  me: PlayerMe;
  onClose: () => void;
}) {
  const form = useRegistration(me);
  const [worn, setWorn] = useState(false);
  return (
    <Task
      title={worn ? "Registered" : "Register"}
      paint="accent"
      className={`stride-register ${form.stale && !worn ? "stride-register--stale" : ""}`}
      onClose={onClose}
      busy={form.working}
      unsaved={!worn && form.unsaved}
      footer={
        worn ? (
          <Onward onClose={onClose} />
        ) : (
          <RegistrationFoot form={form} label="Register" />
        )
      }
    >
      <Styles href={registerCss} />
      {worn ? (
        <Worn me={me} name={form.name.trim()} typed={form.number.trim()} />
      ) : (
        <Form
          id={FORM}
          className="stride-register__form"
          onSubmitCapture={form.check}
          onSubmit={(event) => {
            event.preventDefault();
            void form.save().then((said) => {
              if (said) setWorn(true);
            });
          }}
        >
          {form.identity}
          <div>
            {form.hollow}
            {form.line(form.seen)}
          </div>
        </Form>
      )}
    </Task>
  );
}

/** The blank sweater of the first page takes the name and the number. */
function Worn({
  me,
  name,
  typed,
}: {
  me: PlayerMe;
  name: string;
  typed: string;
}) {
  const [team] = profileTeams(me);
  const colors = lookOf(team, true).dark;
  const number = team?.numeral || typed;
  return (
    <div className="stride-register__worn">
      <Sweater colors={colors} />
      <Sweater
        number={number}
        name={name}
        colors={colors}
        label={`${name}, ${number}`}
      />
      <span className="sr-only" role="status">
        Registered
      </span>
    </div>
  );
}

/** What comes after registering: a team to ask, where there is one, else the page beneath. */
function Onward({ onClose }: { onClose: () => void }) {
  const join = useJoin();
  const navigate = useNavigate();
  const { guild } = useWorkspace();
  const button = useRef<HTMLButtonElement>(null);
  const asks = join.view?.teams.some((team) => team.canAsk);
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  return (
    <Button
      key="onward"
      ref={button}
      variant="primary"
      size="big"
      wide
      working={join.loading}
      onClick={() => {
        onClose();
        if (asks)
          void navigate({ to: playerPaths.home, search: clubSearch(guild) });
      }}
    >
      {asks ? JOIN_ASK_TEAM : "Done"}
    </Button>
  );
}
