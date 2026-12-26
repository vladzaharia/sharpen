import { CircleAlert } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  Crest,
  Form,
  SelectField,
  Switch,
  TextField,
} from "../../../packages/ui/src";
import { DISCORD_MESSAGES, DISCORD_MESSAGES_SEEN } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { clubCrest } from "../../brand";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { RingImage } from "../../ui";
import { useWorkspace } from "../../workspace";
import type { PlayerMe } from "./api";
import { useNeedsSignal } from "./next/signal";
import registerCss from "./register.css?url";
import { useProfileWrite } from "./shared";
import { profileTeams } from "./teams";

const CUSTOM = "custom";
const NONE = "none";
export const FORM = "player-register";
const listOf = new Intl.ListFormat("en", { type: "conjunction" });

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
  const [team, setTeam] = useState(saved.teamId ?? CUSTOM);
  const missing =
    team !== CUSTOM && !saved.teams.some((row) => row.id === team);
  // A team that is gone leaves the choice empty rather than turning into Other. Without the
  // team module nothing is chosen: what is saved goes along, and a team that is gone is dropped.
  const gone = needsTeam && teamOn && missing;
  const selected = gone ? "" : !teamOn && missing ? CUSTOM : team;
  const [custom, setCustom] = useState(saved.customTeam);
  const [hollow, setHollow] = useState(saved.hollow ?? NONE);
  const savedMessages = me.prefs?.discordMessages !== false;
  const [messages, setMessages] = useState(savedMessages);
  /* Teammates are the Team module's; only Edit profile asks. */
  const asksMessages = part === "identity" && teamOn;
  const [failure, setFailure] = useState<string>();
  const nameField = useRef<HTMLInputElement>(null);
  const numberField = useRef<HTMLInputElement>(null);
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
  /** Sends what was typed. What says so, when it took. */
  const save = async () => {
    if (working || stale || gone) return;
    setFailure(undefined);
    setSent(true);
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
        outcome.notify(me.registered ? "Profile saved." : "Registered.");
    if (outcome.kind === "failed" && outcome.field === "expectedMemberships") {
      setReviewed("");
      setRefreshing(true);
      try {
        await reload();
      } finally {
        setRefreshing(false);
      }
    } else setFailure(outcome.message);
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
        pattern="\d{1,2}"
        data-invalid="Enter 0–99 or 00."
        required
        disabled={working}
        value={number}
        onChange={(event) => setNumber(event.target.value)}
      />
    </div>
  );
  const identity = (
    <>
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
                { value: CUSTOM, label: "Other / Independent" },
              ]}
              value={selected}
              disabled={working}
              onValueChange={setTeam}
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
      <TextField
        label="Name"
        ref={nameField}
        name="name"
        autoComplete="name"
        maxLength={80}
        required
        pattern=".*\S.*"
        data-invalid="Enter your name."
        disabled={working}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      {gone && (
        <p className="field-error" role="alert">
          <CircleAlert size={15} aria-hidden />
          Choose a team again.
        </p>
      )}
      {needsTeam && teamOn && selected === CUSTOM && (
        <TextField
          label="Custom team"
          name="customTeam"
          maxLength={80}
          value={custom}
          disabled={working}
          onChange={(event) => setCustom(event.target.value)}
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
        disabled={working}
        onValueChange={setHollow}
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
    failure,
    unsaved:
      name !== saved.name ||
      number !== saved.number ||
      team !== (saved.teamId ?? CUSTOM) ||
      custom !== saved.customTeam ||
      hollow !== (saved.hollow ?? NONE) ||
      (asksMessages && messages !== savedMessages),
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
    save,
  };
}

/** The foot of both forms: the save, or what has to be looked at first. */
export function RegistrationFoot({
  form,
  label,
  busy = false,
}: {
  form: ReturnType<typeof useRegistration>;
  label: string;
  busy?: boolean;
}) {
  return form.stale ? (
    <>
      <p className="stride-register__refused" role="alert">
        <CircleAlert aria-hidden />
        <span>Your teams changed. Check your jersey number.</span>
      </p>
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
      {form.failure && (
        <p className="stride-register__refused" role="alert">
          <CircleAlert aria-hidden />
          <span>{form.failure}</span>
        </p>
      )}
      <Button
        key="save"
        type="submit"
        form={FORM}
        variant="primary"
        size="big"
        wide
        blocked={form.noSignal}
        working={form.working}
        disabled={busy}
      >
        {label}
      </Button>
    </>
  );
}

/** What somebody who is not registered yet gets. */
export function RegisterTask({
  me,
  onClose,
}: {
  me: PlayerMe;
  onClose: () => void;
}) {
  const form = useRegistration(me);
  return (
    <Task
      title="Register"
      paint="accent"
      className={`stride-register ${form.stale ? "stride-register--stale" : ""}`}
      onClose={onClose}
      busy={form.working}
      unsaved={form.unsaved}
      footer={<RegistrationFoot form={form} label="Register" />}
    >
      <Styles href={registerCss} />
      <Form
        id={FORM}
        className="stride-register__form"
        onSubmit={(event) => {
          event.preventDefault();
          void form.save().then((said) => {
            if (!said) return;
            said();
            onClose();
          });
        }}
      >
        {form.identity}
        <div>
          {form.hollow}
          <p className="field-hint">{form.seen}</p>
        </div>
      </Form>
    </Task>
  );
}
